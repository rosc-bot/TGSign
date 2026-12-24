"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseTgProxy = parseTgProxy;
exports.runJob = runJob;
const checkin_1 = require("./checkin");
const embywatch_1 = require("./embywatch");
const cloudflare_1 = require("./cloudflare");
const custom_1 = require("./custom");
const autoreg_1 = require("./autoreg");
const database_1 = require("../db/database");
const appClient_1 = require("../tg/appClient");
const notify_1 = require("./notify");
/** Looks a proxy id up in the settings list. */
function proxyUrlById(proxyId) {
    if (!proxyId)
        return undefined;
    try {
        const row = database_1.db
            .prepare("SELECT value FROM settings WHERE key = ?")
            .get("proxies");
        if (!row?.value)
            return undefined;
        const list = JSON.parse(row.value);
        return list.find((p) => p.id === proxyId)?.url;
    }
    catch {
        return undefined;
    }
}
/** The proxy id a job or its template carries, if any. */
function configProxyId(jobConfig, templateId) {
    const readProxyId = (raw) => {
        if (!raw)
            return undefined;
        try {
            let c = JSON.parse(raw);
            if (typeof c === "string")
                c = JSON.parse(c);
            return c?.proxyId || undefined;
        }
        catch {
            return undefined;
        }
    };
    let fromTemplate;
    if (templateId) {
        const row = database_1.db
            .prepare("SELECT config FROM job_templates WHERE id = ?")
            .get(templateId);
        fromTemplate = readProxyId(row?.config);
    }
    return fromTemplate ?? readProxyId(jobConfig);
}
/**
 * Exit for this account's Telegram connection: the account's own proxy, and nothing
 * else. Every other place a session is used (login, status checks, the messenger) goes
 * through the account proxy too, so anything else here would put one auth key behind two
 * IPs -- which Telegram answers with AUTH_KEY_DUPLICATED and an invalidated session. A
 * job/template proxy is for the browser side instead (see resolveWebProxyUrl).
 */
function resolveTgProxyUrl(accountProxyId, job) {
    const configured = configProxyId(job.config, job.templateId);
    if (configured && configured !== accountProxyId) {
        console.warn(`[runner] Job "${job.name}": proxy "${configured}" is set on the job/template but the ` +
            `Telegram connection follows the account's proxy (${accountProxyId ?? "none"}); the job ` +
            `proxy is used for the browser only. Set it on the account (and re-authenticate) to ` +
            `route Telegram through it.`);
    }
    return proxyUrlById(accountProxyId);
}
/**
 * Exit for the browser side (Cloudflare challenges, Mini Apps): the job's or template's
 * proxy when one is set, otherwise the account's. Cloudflare judges the exit IP, so this
 * one is meant to be chosen per job, and the browser holds no Telegram session.
 */
function resolveWebProxyUrl(accountProxyId, job) {
    return proxyUrlById(configProxyId(job.config, job.templateId) ?? accountProxyId);
}
function parseTgProxy(proxyUrl) {
    if (!proxyUrl)
        return undefined;
    try {
        const u = new URL(proxyUrl);
        const proto = u.protocol.replace(":", "");
        if (proto !== "socks5" && proto !== "socks4" && proto !== "socks")
            return undefined;
        return {
            ip: u.hostname,
            port: Number(u.port) || 1080,
            socksType: proto === "socks4" ? 4 : 5,
            username: u.username || undefined,
            password: u.password || undefined,
        };
    }
    catch {
        return undefined;
    }
}
// Account-level FloodWait gate (borrowed from TG-Persona): once Telegram
// rate-limits an account, every job for it waits out the cooldown instead
// of piling on. Map accountId -> cooldown-until epoch ms.
const floodGate = new Map();
function floodWaitSeconds(err) {
    const m = String(err?.message ?? err ?? "").match(/FLOOD_WAIT_(\d+)|flood[^0-9]*(\d+)\s*(?:s|sec)/i);
    const n = m ? Number(m[1] ?? m[2]) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
}
async function waitFloodGate(accountId, signal) {
    const until = floodGate.get(accountId ?? "none") ?? 0;
    const wait = until - Date.now();
    if (wait <= 0)
        return;
    console.warn(`[runner] 账号限流冷却中，等待 ${Math.ceil(wait / 1000)} 秒再执行`);
    if (signal)
        await delayAbortable(wait, signal);
    else
        await new Promise((r) => setTimeout(r, wait));
}
// Exponential backoff with jitter (TGAutoSign: 5m->15m->45m...; scaled down
// here because a run slot is held): ~20-40s, 60-120s, 180-300s.
function retryDelayMs(attempt, err) {
    const flood = floodWaitSeconds(err);
    if (flood)
        return Math.min(flood, 900) * 1000 + Math.floor(Math.random() * 15000);
    const base = [20000, 60000, 180000][Math.min(attempt - 1, 2)];
    return base + Math.floor(Math.random() * base);
}
function delayAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error("任务已取消"));
            return;
        }
        const timer = setTimeout(resolve, ms);
        signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new Error("任务已取消"));
        }, { once: true });
    });
}
// Fatal auth errors: session is dead, retrying only adds risk. Mark the
// account session_expired (scheduler then stops its jobs) and alert once.
const FATAL_AUTH_RE = /AUTH_KEY_UNREGISTERED|AUTH_KEY_DUPLICATED|AUTH_KEY_INVALID|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED|USER_DEACTIVATED_BAN|PHONE_NUMBER_BANNED/i;
function isFatalAuthError(err) {
    return FATAL_AUTH_RE.test(String(err?.errorMessage ?? err?.message ?? err ?? ""));
}
async function runJob(job, account, detailLogs, signal) {
    let lastError;
    // Browser exits refused during this run, shared by every attempt below: retrying a
    // proxy Cloudflare has already turned down only replays the refusal
    const cfRun = (0, cloudflare_1.newCfRunState)();
    const embyRun = { completedAccounts: new Map() };
    if (job.jobType !== 'embywatch') {
        await waitFloodGate(account?.id, signal);
        if (account?.id) {
            await require("../tg/liveClient").suspendLiveClient(account.id).catch(() => { });
        }
    }
    // retryMax is the number of attempts, so 0 (or a blank field) means "one
    // attempt, no retries" -- never "skip the job entirely".
    const maxAttempts = Math.max(1, Number(job.retryMax) || 1);
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (signal?.aborted)
            throw new Error("任务已取消");
        try {
            switch (job.jobType) {
                case "checkin": {
                    if (!account)
                        throw new Error("该任务没有绑定账号，请在任务编辑里选择账号");
                    if (!account.sessionString)
                        throw new Error("该账号没有登录会话，请先在「TG 账号」里登录认证");
                    if (!account.apiId || !account.apiHash)
                        throw new Error("该账号没有 Telegram API 凭据，请补上 API ID/Hash 或配置全局默认值");
                    // Telegram follows the account's exit; the browser may use the job's
                    const checkinProxy = parseTgProxy(resolveTgProxyUrl(account.proxyId, job));
                    const checkinProxyUrl = resolveWebProxyUrl(account.proxyId, job);
                    const checkinDevice = (0, appClient_1.resolveAppClientParams)(account.id, account.appClientId);
                    let checkinCfg = {};
                    try {
                        // For template-linked jobs, use template config as base then overlay job config
                        if (job.templateId) {
                            const tplRow = database_1.db
                                .prepare("SELECT config FROM job_templates WHERE id = ?")
                                .get(job.templateId);
                            if (tplRow?.config) {
                                let t = JSON.parse(tplRow.config);
                                if (typeof t === "string")
                                    t = JSON.parse(t);
                                checkinCfg = { ...checkinCfg, ...t };
                            }
                        }
                        if (job.config) {
                            let c = JSON.parse(job.config);
                            if (typeof c === "string")
                                c = JSON.parse(c);
                            checkinCfg = { ...checkinCfg, ...c };
                        }
                    }
                    catch {
                        /* ignore */
                    }
                    const log = await (0, checkin_1.runCheckin)(account.apiId, account.apiHash, account.sessionString, job.botUsername, job.replyTimeoutMs, job.startCommand, job.checkinButton, attempt, job.retryMax, signal, checkinProxy, checkinDevice, checkinCfg.successContains, checkinCfg.failContains, checkinCfg.cfChallenge ?? false, checkinProxyUrl, cfRun);
                    detailLogs?.push(log);
                    break;
                }
                case "embywatch": {
                    let jobCfg = JSON.parse(job.config ?? "{}");
                    if (typeof jobCfg === "string")
                        jobCfg = JSON.parse(jobCfg);
                    let config = jobCfg;
                    // Template-linked jobs: merge template config (settings) with job config (credentials)
                    if (job.templateId) {
                        const tplRow = database_1.db
                            .prepare("SELECT config FROM job_templates WHERE id = ?")
                            .get(job.templateId);
                        if (tplRow?.config) {
                            let tplCfg = JSON.parse(tplRow.config);
                            if (typeof tplCfg === "string")
                                tplCfg = JSON.parse(tplCfg);
                            config = { ...tplCfg, ...jobCfg };
                        }
                    }
                    const hasEmbyCreds = typeof embywatch_1.normalizeEmbyAccounts === "function"
                        ? (0, embywatch_1.normalizeEmbyAccounts)(config).length > 0
                        : Boolean((config.username && config.password) || (Array.isArray(config.accounts) && config.accounts.some((a) => a?.username && a?.password)));
                    if (!hasEmbyCreds)
                        throw new Error("请填写 Emby 用户名和密码");
                    const isMultiEmby = Array.isArray(config.accounts) && config.accounts.length > 1;
                    const log = isMultiEmby
                        ? await (0, embywatch_1.runEmbywatch)(job.botUsername, config, signal, embyRun)
                        : await (0, embywatch_1.runEmbywatch)(job.botUsername, config, signal);
                    detailLogs?.push(log);
                    break;
                }
                case "custom": {
                    if (!account)
                        throw new Error("该任务没有绑定账号，请在任务编辑里选择账号");
                    if (!account.sessionString)
                        throw new Error("该账号没有登录会话，请先在「TG 账号」里登录认证");
                    if (!account.apiId || !account.apiHash)
                        throw new Error("该账号没有 Telegram API 凭据，请补上 API ID/Hash 或配置全局默认值");
                    const rawCfg = JSON.parse(job.config ?? '{"actions":[]}');
                    // Telegram follows the account's exit; the browser may use the job's
                    const customProxy = parseTgProxy(resolveTgProxyUrl(account.proxyId, job));
                    const customProxyUrl = resolveWebProxyUrl(account.proxyId, job);
                    const customDevice = (0, appClient_1.resolveAppClientParams)(account.id, account.appClientId);
                    const customLog = await (0, custom_1.runCustom)(account.apiId, account.apiHash, account.sessionString, job.botUsername, rawCfg, signal, customProxy, customDevice, customProxyUrl, cfRun);
                    detailLogs?.push(customLog);
                    break;
                }
                case "autoreg": {
                    if (!account)
                        throw new Error("该任务没有绑定账号，请在任务编辑里选择账号");
                    if (!account.sessionString)
                        throw new Error("该账号没有登录会话，请先在「TG 账号」里登录认证");
                    if (!account.apiId || !account.apiHash)
                        throw new Error("该账号没有 Telegram API 凭据，请补上 API ID/Hash 或配置全局默认值");
                    let autoregCfg = {};
                    try {
                        // Template-linked jobs: template config as base, job config overlaid
                        if (job.templateId) {
                            const tplRow = database_1.db
                                .prepare("SELECT config FROM job_templates WHERE id = ?")
                                .get(job.templateId);
                            if (tplRow?.config) {
                                let t = JSON.parse(tplRow.config);
                                if (typeof t === "string")
                                    t = JSON.parse(t);
                                autoregCfg = { ...autoregCfg, ...t };
                            }
                        }
                        if (job.config) {
                            let c = JSON.parse(job.config);
                            if (typeof c === "string")
                                c = JSON.parse(c);
                            autoregCfg = { ...autoregCfg, ...c };
                        }
                    }
                    catch {
                        /* ignore */
                    }
                    const autoregProxy = parseTgProxy(resolveTgProxyUrl(account.proxyId, job));
                    const autoregDevice = (0, appClient_1.resolveAppClientParams)(account.id, account.appClientId);
                    const autoregLog = await (0, autoreg_1.runAutoreg)(account.apiId, account.apiHash, account.sessionString, job.botUsername, job.startCommand, autoregCfg, signal, autoregProxy, autoregDevice, job.replyTimeoutMs);
                    detailLogs?.push(autoregLog);
                    break;
                }
                default:
                    throw new Error(`未知任务类型： ${job.jobType}`);
            }
            return;
        }
        catch (err) {
            if (err instanceof checkin_1.CheckinError)
                detailLogs?.push(err.log);
            if (err instanceof custom_1.CustomJobError)
                detailLogs?.push(err.log);
            if (err instanceof autoreg_1.AutoregJobError)
                detailLogs?.push(err.log);
            if (err?.name === "EmbywatchError" && err.log)
                detailLogs?.push(err.log);
            lastError = err;
            if (isFatalAuthError(err) && account?.id) {
                try { database_1.db.prepare("UPDATE tg_accounts SET auth_status = 'session_expired' WHERE id = ?").run(account.id); } catch {}
                console.error(`[runner] fatal auth error, account ${account.id} marked session_expired:`, err?.message ?? err);
                void (0, notify_1.notifySystemEvent)(
                  `🚨 会话守护：账号「${account.name ?? account.id}」TG 会话已失效，已停止该账号全部任务，请重新登录`,
                  `session-expired:${account.id}`);
                throw new Error('TG 会话已失效，已停止该账号全部任务，请在「TG 账号」重新登录');
            }
            const fw = floodWaitSeconds(err);
            if (fw)
                floodGate.set(account?.id ?? "none", Date.now() + Math.min(fw, 900) * 1000);
            // A cancelled job must not be retried, and must report as cancelled even
            // if the underlying failure surfaced as something else.
            if (signal?.aborted)
                throw new Error("任务已取消");
            // Emby concurrent-stream limit is temporary (zombie/other session):
            // retrying seconds later only hammers the login endpoint. Surface it
            // now; the scheduler defers the next run and skips the circuit breaker.
            if (err?.code === 'EMBY_CONCURRENT_LIMIT' || /maximum concurrent streams|并发播放数已达上限/i.test(String(err?.message ?? err)))
                throw err;
            console.error(`[runner] Job "${job.name}" attempt ${attempt}/${maxAttempts} failed:`, err);
            if (attempt < maxAttempts && signal) {
                await delayAbortable(retryDelayMs(attempt, err), signal).catch((sleepErr) => {
                    if (signal.aborted)
                        throw sleepErr;
                    throw lastError;
                });
            }
            else if (attempt < maxAttempts) {
                await new Promise((r) => setTimeout(r, retryDelayMs(attempt, err)));
            }
        }
    }
    throw lastError;
}
