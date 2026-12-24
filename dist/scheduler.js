"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_SCHEDULE_GAP_MINUTES = void 0;
exports.getScheduleGapMinutes = getScheduleGapMinutes;
exports.resolveJobTimezone = resolveJobTimezone;
exports.resolveRunEveryDays = resolveRunEveryDays;
exports.daysUntilNextRun = daysUntilNextRun;
exports.loadEligibleJobs = loadEligibleJobs;
exports.executeJob = executeJob;
exports.refreshScheduler = refreshScheduler;
exports.purgeOldLogs = purgeOldLogs;
exports.purgeTrashJobs = purgeTrashJobs;
exports.sessionGuardSweep = sessionGuardSweep;
exports.reconcileOrphanedRuns = reconcileOrphanedRuns;
exports.startScheduler = startScheduler;
exports.getSchedulerStatus = getSchedulerStatus;
exports.skipNextRun = skipNextRun;
const database_1 = require("./db/database");
const secretColumns_1 = require("./db/secretColumns");
const runner_1 = require("./jobs/runner");
const notify_1 = require("./jobs/notify");
const luxon_1 = require("luxon");
const cancellation_1 = require("./jobs/cancellation");
const scheduler_utils_1 = require("./scheduler-utils");
const runWarnings_1 = require("./jobs/runWarnings");
const schedule = new Map();
const runningJobIds = new Set();
/** Node's setTimeout delay is a 32-bit signed int; larger values overflow and
 * fire almost immediately (coerced to 1ms). See issue #25. */
const MAX_TIMEOUT_MS = 2147483647;
/**
 * setTimeout for delays that may exceed Node's 32-bit limit (~24.8 days).
 * Chains timers, re-arming until the remaining delay fits. `onTimer` is called
 * with each armed timer handle so the caller can keep a clearable reference to
 * the currently-pending timer.
 */
function armLongTimeout(delayMs, callback, onTimer) {
    if (delayMs <= MAX_TIMEOUT_MS) {
        onTimer(setTimeout(callback, delayMs));
        return;
    }
    onTimer(setTimeout(() => armLongTimeout(delayMs - MAX_TIMEOUT_MS, callback, onTimer), MAX_TIMEOUT_MS));
}
exports.DEFAULT_SCHEDULE_GAP_MINUTES = 2;
const MAX_SCHEDULE_GAP_MINUTES = 30;
/** Minimum minutes between scheduled runs. 0 disables staggering. */
function getScheduleGapMinutes() {
    const row = database_1.db
        .prepare("SELECT value FROM settings WHERE key = 'schedule_min_gap_minutes'")
        .get();
    if (row?.value == null || row.value === "")
        return exports.DEFAULT_SCHEDULE_GAP_MINUTES;
    const n = Number(row.value);
    if (!Number.isFinite(n))
        return exports.DEFAULT_SCHEDULE_GAP_MINUTES;
    return Math.min(MAX_SCHEDULE_GAP_MINUTES, Math.max(0, Math.floor(n)));
}
// Cap on simultaneous job executions -- colliding timers queue instead of
// thundering the Telegram client all at once.
const MAX_CONCURRENT_JOBS = 2;
let runningJobs = 0;
const waitingJobs = [];
// One job per Telegram account at a time: two sessions of the same account
// acting simultaneously is a classic automation signal (TG-Persona flood gate).
const runningAccounts = new Set();
// Slot key shared by the scheduler and the manual-run API so one account is
// never driven by two runs at once (two Emby logins on one account revoke each
// other's token; two Telegram sessions of one account look like a flood bot).
function slotKeyForJob(job, account) {
    if (job?.jobType !== 'embywatch')
        return account?.id ?? job?.accountId ?? 'none';
    let cfg = job?.config;
    if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg); } catch { cfg = {}; } }
    const users = Array.isArray(cfg?.accounts) ? cfg.accounts.map(a => a && a.username).filter(Boolean) : [];
    const names = Array.from(new Set([cfg?.username, ...users].map(u => String(u || '').trim().toLowerCase()).filter(Boolean)));
    if (names.length > 1)
        return names.map(n => `emby-${n}`);
    const name = names[0] || '';
    return `emby-${name || job?.id}`;
}
exports.slotKeyForJob = slotKeyForJob;
function normalizeSlotKeys(slotKey) {
    if (Array.isArray(slotKey)) {
        const uniq = Array.from(new Set(slotKey.map(k => k ?? 'none')));
        return uniq.length ? uniq : ['none'];
    }
    return [slotKey ?? 'none'];
}
async function runWithSlot(slotKey, fn) {
    await acquireRunSlot(slotKey);
    try { return await fn(); }
    finally { releaseRunSlot(slotKey); }
}
exports.runWithSlot = runWithSlot;
async function acquireRunSlot(accountId) {
    const keys = normalizeSlotKeys(accountId);
    if (runningJobs < MAX_CONCURRENT_JOBS && keys.every((k) => !runningAccounts.has(k))) {
        runningJobs++;
        for (const k of keys)
            runningAccounts.add(k);
        return;
    }
    await new Promise((resolve) => waitingJobs.push({ keys, resolve }));
}
function releaseRunSlot(accountId) {
    for (const k of normalizeSlotKeys(accountId))
        runningAccounts.delete(k);
    runningJobs--;
    // Wake every waiter that now fits (global cap + per-account serial)
    for (let i = 0; i < waitingJobs.length && runningJobs < MAX_CONCURRENT_JOBS;) {
        const w = waitingJobs[i];
        if (w.keys.some((k) => runningAccounts.has(k))) { i++; continue; }
        waitingJobs.splice(i, 1);
        runningJobs++;
        for (const k of w.keys)
            runningAccounts.add(k);
        w.resolve();
    }
}
/**
 * Resolves a job's timezone for scheduling. Empty means "follow the
 * default_timezone setting"; invalid zones fall back rather than producing
 * NaN timers.
 */
function resolveJobTimezone(jobTimezone) {
    const tz = jobTimezone || (0, database_1.getDefaultTimezone)();
    if (luxon_1.IANAZone.isValidZone(tz))
        return tz;
    const fallback = (0, database_1.getDefaultTimezone)();
    return luxon_1.IANAZone.isValidZone(fallback) ? fallback : database_1.FALLBACK_TIMEZONE;
}
function checkDailyRunEnabled() {
    const row = database_1.db
        .prepare("SELECT value FROM settings WHERE key = 'check_daily_run'")
        .get();
    return row?.value !== "false";
}
// Small deterministic PRNG (FNV-1a hash seed -> mulberry32 step) so a run-every
// range resolves to a value that is stable for a given seed, not re-rolled on
// every scheduler refresh.
function seededRandom(seed) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    let a = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
// Resolve the effective interval from a [min, max] range for a given seed. A
// null/absent max (or max <= min) yields the fixed min, preserving the old
// single-value behaviour exactly.
function intervalFromSeed(min, max, seed) {
    const lo = Math.max(1, Math.floor(min));
    const hi = max != null ? Math.floor(max) : lo;
    if (hi <= lo)
        return lo;
    return lo + Math.floor(seededRandom(seed) * (hi - lo + 1));
}
/**
 * The interval to defer by after a run, resolved from the range. Seeded by the
 * job's last successful run so the value stays stable across refreshes/restarts
 * within a cycle and re-rolls only once a new successful run is recorded.
 */
function resolveRunEveryDays(jobId, min, max) {
    const row = database_1.db
        .prepare("SELECT ran_at FROM job_logs WHERE job_id = ? AND status = 'success' ORDER BY ran_at DESC LIMIT 1")
        .get(jobId);
    return intervalFromSeed(min, max, `${jobId}:${row?.ran_at ?? "first"}`);
}
function daysUntilNextRun(jobId, tz, runEveryDays, runEveryDaysMax) {
    const row = database_1.db
        .prepare("SELECT ran_at FROM job_logs WHERE job_id = ? AND status = 'success' ORDER BY ran_at DESC LIMIT 1")
        .get(jobId);
    if (!row)
        return 0;
    // Same seed as resolveRunEveryDays so the scheduled date is consistent whether
    // it was set after a run or recomputed on restart.
    const runEvery = intervalFromSeed(runEveryDays, runEveryDaysMax, `${jobId}:${row.ran_at}`);
    const lastRun = luxon_1.DateTime.fromISO(row.ran_at, { zone: "utc" })
        .setZone(tz)
        .startOf("day");
    const today = luxon_1.DateTime.now().setZone(tz).startOf("day");
    const daysSince = Math.floor(today.diff(lastRun, "days").days);
    return daysSince >= runEvery ? 0 : runEvery - daysSince;
}
function loadEligibleJobs() {
    const rows = database_1.db
        .prepare(`
    SELECT j.*,
           a.api_id, a.api_hash, a.session_string, a.auth_status, a.proxy_id AS account_proxy_id,
           a.name AS account_name, a.phone_number, a.created_at AS account_created_at, a.disabled AS account_disabled,
           a.app_client_id AS account_app_client_id
    FROM jobs j
    LEFT JOIN tg_accounts a ON j.account_id = a.id
    WHERE j.enabled = 1
      AND j.retired IS NULL
      AND (j.job_type = 'embywatch' OR j.account_id IS NULL OR (a.id IS NOT NULL AND a.disabled = 0))
      AND (
        (j.job_type NOT IN ('checkin', 'custom', 'autoreg'))
        OR (a.auth_status = 'authenticated' AND a.session_string IS NOT NULL)
      )
  `)
        .all();
    return rows.map((row) => ({
        job: {
            id: row.id,
            name: row.name,
            accountId: row.account_id ?? null,
            jobType: row.job_type,
            botUsername: row.bot_username,
            scheduleWindowStart: row.schedule_window_start,
            scheduleWindowEnd: row.schedule_window_end,
            timezone: row.timezone,
            replyTimeoutMs: row.reply_timeout_ms,
            retryMax: row.retry_max,
            enabled: Boolean(row.enabled),
            createdAt: row.created_at,
            config: row.config ?? null,
            startCommand: row.start_command || "/start",
            checkinButton: row.checkin_button || "签到",
            runEveryDays: row.run_every_days ?? 1,
            runEveryDaysMax: row.run_every_days_max ?? null,
        },
        account: row.account_id != null
            ? (() => {
                // Credentials resolve as a pair: the account's own if complete, else global defaults
                const ownApiHash = (0, secretColumns_1.decryptSecret)(row.api_hash);
                const ownCredentials = row.api_id && ownApiHash
                    ? { apiId: row.api_id, apiHash: ownApiHash }
                    : null;
                const credentials = ownCredentials ?? (0, database_1.getDefaultTgApiCredentials)();
                return {
                    id: row.account_id,
                    name: row.account_name,
                    phoneNumber: row.phone_number,
                    apiId: credentials?.apiId ?? null,
                    apiHash: credentials?.apiHash ?? null,
                    sessionString: (0, secretColumns_1.decryptSecret)(row.session_string),
                    authStatus: row.auth_status,
                    proxyId: row.account_proxy_id ?? null,
                    disabled: Boolean(row.account_disabled),
                    appClientId: row.account_app_client_id ?? null,
                    createdAt: row.account_created_at,
                };
            })()
            : null,
    }));
}
// Circuit breaker + account daily action cap (settings-tunable):
// circuit_breaker_failures (default 3 consecutive failed runs -> auto-pause job, 0 disables)
// account_daily_action_limit (default 40 runs/account/day Asia/Shanghai, 0 disables)
function settingInt(key, dflt) {
    try {
        const row = database_1.db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
        if (row?.value == null || row.value === "") return dflt;
        const n = Number(row.value);
        return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : dflt;
    } catch { return dflt; }
}
function accountRunsToday(accountId) {
    const row = database_1.db.prepare(`
      SELECT COUNT(*) AS c FROM job_logs l JOIN jobs j ON j.id = l.job_id
      WHERE j.account_id = ? AND j.job_type != 'embywatch' AND l.status IN ('success','failed','running')
        AND date(l.ran_at, '+8 hours') = date('now', '+8 hours')`).get(accountId);
    return row?.c ?? 0;
}
function tripCircuitBreakerIfNeeded(job) {
    const threshold = settingInt('circuit_breaker_failures', 3);
    if (!threshold) return;
    const recent = database_1.db.prepare(
      `SELECT status FROM job_logs
       WHERE job_id = ?
         AND (
           status = 'success'
           OR (
             status = 'failed'
             AND COALESCE(source, 'scheduler') = 'scheduler'
             AND COALESCE(message, '') NOT IN ('已取消', '已强制停止', '任务因服务器重启被中断')
           )
         )
       ORDER BY ran_at DESC, id DESC LIMIT ?`
    ).all(job.id, threshold);
    if (recent.length >= threshold && recent.every(r => r.status === 'failed')) {
        database_1.db.prepare("UPDATE jobs SET enabled = 0 WHERE id = ?").run(job.id);
        console.error(`[scheduler] circuit breaker: "${job.name}" auto-paused after ${threshold} consecutive failures`);
        void (0, notify_1.notifySystemEvent)(`🚨 熔断暂停：「${job.name}」连续失败 ${threshold} 次，已自动暂停，请检查后手动启用`, `circuit:${job.id}`);
    }
}

// ---- Idempotency + session guard + trash purge ----
// idempotent_daily_checkin (default 1): a checkin/custom job that already
// succeeded today (job timezone) is never re-sent by the scheduler; manual
// runs bypass this (operator intent). Set 0 to disable.
function succeededToday(job) {
    if (!settingInt('idempotent_daily_checkin', 1)) return false;
    if (!['checkin', 'custom'].includes(job.jobType)) return false;
    const tz = resolveJobTimezone(job.timezone);
    const start = luxon_1.DateTime.now().setZone(tz).startOf('day');
    const from = start.toUTC().toISO();
    const to = start.plus({ days: 1 }).toUTC().toISO();
    const row = database_1.db.prepare(
      "SELECT ran_at FROM job_logs WHERE job_id = ? AND status = 'success' AND ran_at >= ? AND ran_at < ? ORDER BY ran_at DESC LIMIT 1"
    ).get(job.id, from, to);
    if (row) return row.ran_at;
    const j = database_1.db.prepare("SELECT last_success_at FROM jobs WHERE id = ?").get(job.id);
    if (j?.last_success_at && j.last_success_at >= from && j.last_success_at < to) return j.last_success_at;
    return false;
}
// Session guard: notify at most once per account per day (Asia/Shanghai).
function notifySessionGuard(account, reason) {
    if (!account?.id) return;
    const today = luxon_1.DateTime.now().setZone('Asia/Shanghai').toISODate();
    const key = `session_guard_notified_${account.id}`;
    try {
        const row = database_1.db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
        if (row?.value === today) return;
        database_1.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, today);
    } catch {}
    void (0, notify_1.notifySystemEvent)(
      `🚨 会话守护：账号「${account.name ?? account.id}」${reason}，其 TG 任务已停止调度，请重新登录后再启用`,
      `session-guard:${account.id}`);
}
// Periodic sweep: accounts with enabled TG jobs but a dead/missing session.
function sessionGuardSweep() {
    try {
        const rows = database_1.db.prepare(`
          SELECT a.id, a.name, a.auth_status, a.session_string FROM tg_accounts a
          WHERE a.disabled = 0
            AND EXISTS (SELECT 1 FROM jobs j WHERE j.account_id = a.id AND j.enabled = 1
                        AND j.retired IS NULL AND j.job_type IN ('checkin','custom','autoreg'))
            AND (a.auth_status != 'authenticated' OR a.session_string IS NULL)`).all();
        for (const r of rows)
            notifySessionGuard({ id: r.id, name: r.name },
              r.session_string ? `登录状态异常（${r.auth_status}）` : '没有登录会话');
    } catch (e) { console.warn('[scheduler] session guard sweep failed:', e); }
}
// Trash: soft-deleted jobs (retired = deleted-at ISO) are hard-deleted after 7 days.
const TRASH_RETENTION_DAYS = 7;
function purgeTrashJobs() {
    try {
        const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 86400000).toISOString();
        const { changes } = database_1.db
          .prepare("DELETE FROM jobs WHERE retired IS NOT NULL AND retired < ?").run(cutoff);
        if (changes > 0) console.log(`[scheduler] Purged ${changes} trashed job(s) older than ${TRASH_RETENTION_DAYS} day(s)`);
    } catch (e) { console.warn('[scheduler] trash purge failed:', e); }
}
function mapJobRow(freshJob) {
    return {
        id: freshJob.id,
        name: freshJob.name,
        accountId: freshJob.account_id ?? null,
        jobType: freshJob.job_type,
        botUsername: freshJob.bot_username,
        scheduleWindowStart: freshJob.schedule_window_start,
        scheduleWindowEnd: freshJob.schedule_window_end,
        timezone: freshJob.timezone,
        replyTimeoutMs: freshJob.reply_timeout_ms,
        retryMax: freshJob.retry_max,
        enabled: Boolean(freshJob.enabled),
        createdAt: freshJob.created_at,
        config: freshJob.config ?? null,
        startCommand: freshJob.start_command || "/start",
        checkinButton: freshJob.checkin_button || "签到",
        templateId: freshJob.template_id ?? null,
        runEveryDays: freshJob.run_every_days ?? 1,
        runEveryDaysMax: freshJob.run_every_days_max ?? null,
    };
}
async function executeJob(job, account) {
    try {
        const preFresh = database_1.db.prepare("SELECT * FROM jobs WHERE id = ?").get(job.id);
        if (preFresh)
            job = mapJobRow(preFresh);
    }
    catch (e) {
        console.warn(`[scheduler] "${job.name}" pre-slot refresh failed:`, e);
    }
    const slotKey = slotKeyForJob(job, account);
    runningJobIds.add(job.id);
    await acquireRunSlot(slotKey);
    const detailLogs = [];
    let logId;
    let completed = false;
    try {
        // Re-fetch job settings so changes made after scheduling take effect
        const freshJob = database_1.db
            .prepare("SELECT * FROM jobs WHERE id = ?")
            .get(job.id);
        if (freshJob) {
            job = mapJobRow(freshJob);
        }
        // The slot queue can hold a run for minutes while two other jobs finish:
        // re-check that the job is still wanted and still inside its window.
        if (!freshJob) {
            console.log(`[scheduler] "${job.name}" skipped: deleted while waiting for a run slot`);
            return;
        }
        if (!freshJob.enabled) {
            console.log(`[scheduler] "${job.name}" skipped: disabled while waiting for a run slot`);
            return;
        }
        {
            const tz = resolveJobTimezone(job.timezone);
            const now = luxon_1.DateTime.now().setZone(tz);
            const hhmm = now.hour * 100 + now.minute;
            if (hhmm < job.scheduleWindowStart || hhmm >= job.scheduleWindowEnd) {
                database_1.db.prepare("INSERT INTO job_logs (job_id, ran_at, status, message) VALUES (?, ?, 'skipped', ?)")
                    .run(job.id, new Date().toISOString(), '已过时间窗，跳过本次（排队等待过久）');
                console.warn(`[scheduler] "${job.name}" skipped: window ${job.scheduleWindowStart}-${job.scheduleWindowEnd} passed while waiting for a slot (now ${hhmm})`);
                return;
            }
        }
        const ranAt = new Date().toISOString();
        // Session guard pre-check: never fire TG jobs on a dead session
        if (account && ['checkin', 'custom', 'autoreg'].includes(job.jobType)) {
            const acc = database_1.db.prepare("SELECT auth_status, session_string, disabled FROM tg_accounts WHERE id = ?").get(account.id);
            if (!acc || acc.disabled || acc.auth_status !== 'authenticated' || !acc.session_string) {
                database_1.db.prepare("INSERT INTO job_logs (job_id, ran_at, status, message) VALUES (?, ?, 'skipped', ?)")
                    .run(job.id, ranAt, '会话守护：账号登录已失效，跳过本次，请重新登录');
                console.warn(`[scheduler] "${job.name}" skipped: session guard (auth_status=${acc?.auth_status ?? 'missing'})`);
                notifySessionGuard(account, '登录已失效');
                return;
            }
        }
        // Idempotency: already succeeded today -> do not re-send
        const doneAt = succeededToday(job);
        if (doneAt) {
            database_1.db.prepare("INSERT INTO job_logs (job_id, ran_at, status, message) VALUES (?, ?, 'skipped', ?)")
                .run(job.id, ranAt, '防重复：今天已签到成功，跳过本次，不重复发送');
            console.log(`[scheduler] "${job.name}" skipped: already succeeded today (${doneAt})`);
            completed = true;
            return;
        }
        const dailyLimit = settingInt('account_daily_action_limit', 40);
        if (dailyLimit && job.jobType !== 'embywatch' && job.accountId != null && accountRunsToday(job.accountId) >= dailyLimit) {
            database_1.db.prepare("INSERT INTO job_logs (job_id, ran_at, status, message) VALUES (?, ?, 'skipped', ?)")
                .run(job.id, ranAt, `已达账号每日动作上限（${dailyLimit} 次），跳过本次`);
            console.warn(`[scheduler] "${job.name}" skipped: account daily action limit ${dailyLimit} reached`);
            return;
        }
        logId = database_1.db
            .prepare("INSERT INTO job_logs (job_id, ran_at, status, message) VALUES (?, ?, 'running', '定时执行中')")
            .run(job.id, ranAt).lastInsertRowid;
        const signal = (0, cancellation_1.registerJob)(Number(logId));
        (0, cancellation_1.registerLiveDetail)(Number(logId), detailLogs);
        // Re-fetch session in case it was updated since scheduling
        if (account) {
            const fresh = database_1.db
                .prepare("SELECT session_string FROM tg_accounts WHERE id = ?")
                .get(account.id);
            if (fresh?.session_string)
                account = { ...account, sessionString: (0, secretColumns_1.decryptSecret)(fresh.session_string) };
        }
        await (0, runner_1.runJob)(job, account, detailLogs, signal);
        const detail = detailLogs.length ? JSON.stringify(detailLogs) : null;
        // Warnings ride along with a successful run: the job completed, so failing it
        // would be wrong, but the log should say what didn't work.
        const warnings = (0, runWarnings_1.collectRunWarnings)(job.jobType, detailLogs);
        database_1.db.prepare("UPDATE job_logs SET status = 'success', message = ?, detail = ? WHERE id = ?").run((0, runWarnings_1.completedMessage)(warnings), detail, logId);
        if (warnings.length)
            console.warn(`[scheduler] "${job.name}" completed with warnings: ${warnings.join('; ')}`);
        // Durable stamp; job_logs is pruned by log_retention_days. Only moves
        // forward so a slow run finishing after a later one can't rewind it.
        // Isolated: a failure here must not demote an otherwise successful run.
        try {
            database_1.db.prepare(`UPDATE jobs SET last_success_at = ?
         WHERE id = ? AND (last_success_at IS NULL OR last_success_at < ?)`).run(ranAt, job.id, ranAt);
        }
        catch (e) {
            console.warn(`[scheduler] "${job.name}" last_success_at stamp failed:`, e);
        }
        console.log(`[scheduler] "${job.name}" completed`);
        completed = true;
        void (0, notify_1.notifyJobEvent)("success", (0, notify_1.buildSuccessMessage)(job.name, job.jobType, detailLogs), account, undefined, job.jobType);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const isCancelled = message === "任务已取消";
        // Emby concurrent-stream limit: temporary, not a job failure. Log as
        // skipped (circuit breaker only counts success/failed), no failure
        // notification, and re-arm for tomorrow instead of the full cycle.
        const deferConcurrent = err?.code === 'EMBY_CONCURRENT_LIMIT' || /maximum concurrent streams|并发播放数已达上限/i.test(message);
        if (logId !== undefined) {
            const detail = detailLogs.length ? JSON.stringify(detailLogs) : null;
            try {
                database_1.db.prepare("UPDATE job_logs SET status = ?, message = ?, detail = ? WHERE id = ?").run(deferConcurrent ? 'skipped' : 'failed', isCancelled ? "已取消" : message, detail, logId);
            }
            catch (e) {
                console.warn(`[scheduler] "${job.name}" failed to update job_logs:`, e);
            }
        }
        console.error(`[scheduler] "${job.name}" ${deferConcurrent ? 'deferred (concurrent limit)' : 'failed'}:`, message);
        if (!isCancelled && !deferConcurrent) {
            void (0, notify_1.notifyJobEvent)("failed", (0, notify_1.buildFailureMessage)(job.name, job.jobType, message), account, undefined, job.jobType);
        }
        if (!isCancelled && !deferConcurrent) {
            try { tripCircuitBreakerIfNeeded(job, account); } catch (e) { console.warn('[scheduler] circuit breaker check failed:', e); }
        }
    }
    finally {
        runningJobIds.delete(job.id);
        releaseRunSlot(slotKey);
        if (logId !== undefined) {
            (0, cancellation_1.unregisterJob)(Number(logId));
            (0, cancellation_1.clearLiveDetail)(Number(logId));
        }
        // Only re-arm the timer if the job still exists and is enabled — a job
        // disabled or deleted mid-run must not reschedule itself (refreshJobs is
        // the authority and would otherwise not catch it before the next fire).
        let current;
        try {
            current = database_1.db
                .prepare("SELECT enabled FROM jobs WHERE id = ?")
                .get(job.id);
        }
        catch (e) {
            console.error(`[scheduler] "${job.name}" enabled lookup failed during reschedule:`, e);
            current = { enabled: job.enabled ? 1 : 0 };
        }
        if (current?.enabled) {
            // Only an actually completed run (or today's idempotent skip) rolls
            // the full 7-15 day cycle forward; skipped/cancelled/failed retry tomorrow.
            let days = 1;
            if (completed) {
                try {
                    days = resolveRunEveryDays(job.id, job.runEveryDays ?? 1, job.runEveryDaysMax);
                }
                catch (e) {
                    console.warn(`[scheduler] "${job.name}" resolveRunEveryDays failed, fallback to 1 day:`, e);
                    days = 1;
                }
            }
            try {
                scheduleOne(job, account, days);
            }
            catch (e) {
                // Rescheduling is what keeps the job alive; if it throws, retry
                // shortly instead of leaving the job with no timer at all.
                console.error(`[scheduler] "${job.name}" reschedule failed, retrying in 60s:`, e);
                setTimeout(() => {
                    try { scheduleOne(job, account, days); }
                    catch (e2) { console.error(`[scheduler] "${job.name}" reschedule retry failed:`, e2); }
                }, 60 * 1000);
            }
        }
    }
}
// A job that already ran today (success, failure, skip or a run that died
// mid-way) must not be picked up again today just because the scheduler was
// restarted or refreshed: the next opportunity is tomorrow. Without this a
// restart re-armed a job that had just failed all its attempts.
function ranToday(job) {
    try {
        const tz = resolveJobTimezone(job.timezone);
        const start = luxon_1.DateTime.now().setZone(tz).startOf('day');
        const from = start.toUTC().toISO();
        const to = start.plus({ days: 1 }).toUTC().toISO();
        const row = database_1.db.prepare(
          "SELECT 1 AS x FROM job_logs WHERE job_id = ? AND datetime(ran_at) >= datetime(?) AND datetime(ran_at) < datetime(?) LIMIT 1"
        ).get(job.id, from, to);
        return Boolean(row);
    }
    catch { return false; }
}
function scheduleOne(job, account, daysAhead = 0) {
    if (!daysAhead && ranToday(job))
        daysAhead = 1;
    const existing = schedule.get(job.id);
    if (existing)
        clearTimeout(existing.timer);
    // Stagger away from every other job's slot so runs don't pile into the
    // same minute (issue #10)
    const occupied = Array.from(schedule.values())
        .filter((entry) => entry.job.id !== job.id)
        .map((entry) => entry.nextRun.getTime());
    const timezone = resolveJobTimezone(job.timezone);
    const nextRun = (0, scheduler_utils_1.pickNextRun)(job.scheduleWindowStart, job.scheduleWindowEnd, timezone, daysAhead, { occupied, gapMinutes: getScheduleGapMinutes() });
    const delayMs = Math.max(0, nextRun.toMillis() - Date.now());
    let timer;
    armLongTimeout(delayMs, () => {
        void executeJob(job, account).catch((e) => {
            console.error(`[scheduler] "${job.name}" unhandled execution error:`, e);
        });
    }, (t) => {
        timer = t;
        const entry = schedule.get(job.id);
        if (entry)
            entry.timer = t;
    });
    schedule.set(job.id, {
        job,
        account,
        timezone,
        nextRun: nextRun.toJSDate(),
        timer,
    });
    console.log(`[scheduler] "${job.name}" next run: ${nextRun.toISO()} (in ${Math.round(delayMs / 60000)} min)`);
}
function refreshJobs() {
    const eligible = loadEligibleJobs();
    const eligibleIds = new Set(eligible.map((e) => e.job.id));
    // Remove jobs no longer eligible
    for (const [id, entry] of schedule) {
        if (!eligibleIds.has(id)) {
            clearTimeout(entry.timer);
            schedule.delete(id);
            console.log(`[scheduler] Unscheduled job ${id}`);
        }
    }
    const dailyCheckOn = checkDailyRunEnabled();
    // Add newly eligible jobs, or re-schedule if config changed
    for (const { job, account } of eligible) {
        const existing = schedule.get(job.id);
        const resolvedTz = resolveJobTimezone(job.timezone);
        if (!existing) {
            const daysAhead = dailyCheckOn
                ? daysUntilNextRun(job.id, resolvedTz, job.runEveryDays ?? 1, job.runEveryDaysMax)
                : 0;
            scheduleOne(job, account, daysAhead);
        }
        else {
            // Compare resolved timezones so a default_timezone change reschedules
            // jobs that follow the default
            const scheduleChanged = existing.job.scheduleWindowStart !== job.scheduleWindowStart ||
                existing.job.scheduleWindowEnd !== job.scheduleWindowEnd ||
                existing.timezone !== resolvedTz ||
                existing.job.jobType !== job.jobType ||
                existing.job.botUsername !== job.botUsername ||
                existing.job.accountId !== job.accountId ||
                existing.job.runEveryDays !== job.runEveryDays ||
                existing.job.runEveryDaysMax !== job.runEveryDaysMax;
            if (scheduleChanged) {
                const daysAhead = dailyCheckOn
                    ? daysUntilNextRun(job.id, resolvedTz, job.runEveryDays ?? 1, job.runEveryDaysMax)
                    : 0;
                scheduleOne(job, account, daysAhead);
            }
            else if (existing.nextRun.getTime() < Date.now() - 60000 && !runningJobIds.has(job.id)) {
                const daysAhead = dailyCheckOn
                    ? daysUntilNextRun(job.id, resolvedTz, job.runEveryDays ?? 1, job.runEveryDaysMax)
                    : 0;
                console.warn(`[scheduler] Self-healing overdue job "${job.name}" (was ${existing.nextRun.toISOString()})`);
                scheduleOne(job, account, daysAhead);
            }
            else {
                // Keep the timer but update the stored snapshot so status reflects current settings
                schedule.set(job.id, { ...existing, job, account });
            }
        }
    }
}
function refreshScheduler() {
    refreshJobs();
}
/** Deletes job logs older than the configured retention window. 0 keeps everything. */
function purgeOldLogs() {
    const row = database_1.db
        .prepare("SELECT value FROM settings WHERE key = 'log_retention_days'")
        .get();
    const days = Number(row?.value ?? 0);
    if (!Number.isFinite(days) || days <= 0)
        return;
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const { changes } = database_1.db
        .prepare("DELETE FROM job_logs WHERE ran_at < ? AND status != 'running'")
        .run(cutoff);
    if (changes > 0) {
        console.log(`[scheduler] Purged ${changes} job log(s) older than ${days} day(s)`);
    }
}
/**
 * Mark any job_logs still in 'running' state as failed. On a fresh process
 * start nothing is actually running, so a leftover 'running' row means the
 * previous process was killed mid-run (e.g. during an upgrade), leaving the
 * log stuck and un-stoppable. (issue #18)
 */
function reconcileOrphanedRuns() {
    const { changes } = database_1.db
        .prepare("UPDATE job_logs SET status = 'failed', message = '任务因服务器重启被中断' WHERE status = 'running'")
        .run();
    if (changes > 0) {
        console.log(`[scheduler] Marked ${changes} interrupted run(s) as failed`);
    }
}
function startScheduler() {
    console.log("[scheduler] Starting");
    reconcileOrphanedRuns();
    refreshJobs();
    // Re-check every 5 minutes to pick up new/changed jobs
    setInterval(() => { try { refreshJobs(); } catch (e) { console.error('[scheduler] refreshJobs failed:', e); } }, 5 * 60 * 1000);
    purgeOldLogs();
    // Retention sweep is cheap, so hourly keeps the table tidy without load
    setInterval(() => { try { purgeOldLogs(); } catch (e) { console.error('[scheduler] purgeOldLogs failed:', e); } }, 60 * 60 * 1000);
    purgeTrashJobs();
    setInterval(() => { try { purgeTrashJobs(); } catch (e) { console.error('[scheduler] purgeTrashJobs failed:', e); } }, 60 * 60 * 1000);
    sessionGuardSweep();
    setInterval(sessionGuardSweep, 30 * 60 * 1000);
}
function getSchedulerStatus() {
    return Array.from(schedule.values()).map(({ job, nextRun }) => ({
        jobId: job.id,
        jobName: job.name,
        jobType: job.jobType,
        nextRun: nextRun.toISOString(),
    }));
}
/**
 * Drops a job's pending run and arms the one after it, which is how an operator calls off a
 * run they can see coming without disabling the job. The job keeps its schedule; only this
 * occurrence is given up, so the list shows it again on its next eligible day.
 */
function skipNextRun(jobId) {
    const entry = schedule.get(jobId);
    if (!entry)
        return { ok: false };
    // Counted from the pending run's own day, not from today: that run may already be days out
    // (its window has passed today), and a day counted from today would land on or before it --
    // rescheduling the very run being called off, sometimes to an earlier minute.
    const pendingDay = luxon_1.DateTime.fromJSDate(entry.nextRun)
        .setZone(entry.timezone)
        .startOf("day");
    const today = luxon_1.DateTime.now().setZone(entry.timezone).startOf("day");
    const daysUntilPending = Math.max(0, Math.round(pendingDay.diff(today, "days").days));
    // Past that day, the next opportunity is one interval on -- one day for a daily job
    const interval = checkDailyRunEnabled()
        ? Math.max(1, resolveRunEveryDays(jobId, entry.job.runEveryDays ?? 1, entry.job.runEveryDaysMax))
        : 1;
    const daysAhead = daysUntilPending + interval;
    scheduleOne(entry.job, entry.account, daysAhead);
    const nextRun = schedule.get(jobId)?.nextRun.toISOString();
    console.log(`[scheduler] "${entry.job.name}" run skipped by operator; next run: ${nextRun}`);
    return { ok: true, nextRun };
}
