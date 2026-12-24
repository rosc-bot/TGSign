"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const database_1 = require("../db/database");
const cancellation_1 = require("../jobs/cancellation");
const list_query_1 = require("./list-query");
const router = (0, express_1.Router)();
/** Parses a positive integer query param, clamped to [1, max]. */
function parsePositiveInt(value, fallback, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed))
        return fallback;
    return Math.min(max, Math.max(1, Math.floor(parsed)));
}
function parseNonNegativeInt(value, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed))
        return fallback;
    return Math.max(0, Math.floor(parsed));
}
// 近 N 天按日聚合（北京时间），供前端签到日历热力图与今日大屏准确汇总使用
router.get('/daily', (req, res) => {
    const days = parsePositiveInt(req.query.days, 30, 90);
    const since = new Date(Date.now() - (days + 1) * 86400000).toISOString();
    const rows = database_1.db.prepare(`
    SELECT l.id, l.job_id, l.ran_at, l.status, l.message, j.name AS job_name
    FROM job_logs l
    LEFT JOIN jobs j ON l.job_id = j.id
    WHERE l.retired = 0 AND l.ran_at >= ?
    ORDER BY l.ran_at ASC, l.id ASC
  `).all(since);
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
    const todayKey = fmt.format(new Date());
    const map = new Map();
    let todaySuccess = 0;
    let todayRunning = 0;
    const todayByJob = new Map();
    for (const r of rows) {
        const key = fmt.format(new Date(r.ran_at));
        const cur = map.get(key) || { date: key, success: 0, failed: 0, running: 0, total: 0 };
        if (r.status === 'success') cur.success++;
        else if (r.status === 'failed') cur.failed++;
        else if (r.status === 'running') cur.running++;
        cur.total = cur.success + cur.failed;
        map.set(key, cur);
        if (key === todayKey) {
            if (r.status === 'success') todaySuccess++;
            if (r.status === 'running') todayRunning++;
            const jobState = todayByJob.get(r.job_id) || { fail: null, lastFailAt: 0, okAt: 0 };
            const t = new Date(r.ran_at).getTime() || 0;
            if (r.status === 'failed' && t >= jobState.lastFailAt) {
                jobState.fail = {
                    id: r.id,
                    jobId: r.job_id,
                    jobName: r.job_name,
                    ranAt: r.ran_at,
                    message: r.message,
                };
                jobState.lastFailAt = t;
            }
            if (r.status === 'success' && t >= jobState.okAt) {
                jobState.okAt = t;
            }
            todayByJob.set(r.job_id, jobState);
        }
    }
    const failedJobs = [];
    const recovered = [];
    for (const [jobId, s] of todayByJob) {
        if (!s.fail) continue;
        if (s.okAt && s.okAt >= s.lastFailAt) {
            recovered.push({ jobId, jobName: s.fail.jobName, failAt: s.fail.ranAt, okAt: s.okAt });
        }
        else {
            failedJobs.push(s.fail);
        }
    }
    const out = [];
    const nowBj = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(nowBj);
        d.setDate(d.getDate() - i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        out.push(map.get(key) || { date: key, success: 0, failed: 0, running: 0, total: 0 });
    }
    res.json({
        days: out,
        today: {
            success: todaySuccess,
            failed: failedJobs.length,
            running: todayRunning,
            failedJobs,
            recovered,
        },
    });
});
router.get('/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: '日志 ID 无效，请刷新页面再试' });
        return;
    }
    const row = database_1.db.prepare(`
    SELECT l.id, l.job_id, l.ran_at, l.status, l.message, l.detail,
           j.name AS job_name, j.job_type,
           a.name AS account_name
    FROM job_logs l
    LEFT JOIN jobs j ON l.job_id = j.id
    LEFT JOIN tg_accounts a ON j.account_id = a.id
    WHERE l.id = ?
  `).get(id);
    if (!row) {
        res.status(404).json({ error: '找不到要操作的内容，可能已被删除，请刷新页面再试' });
        return;
    }
    const liveDetail = (0, cancellation_1.getLiveDetail)(id);
    let parsedDetail = null;
    if (!liveDetail && row.detail) {
        try {
            parsedDetail = JSON.parse(row.detail);
        }
        catch {
            parsedDetail = null;
        }
    }
    res.json({
        id: row.id,
        jobId: row.job_id,
        jobName: row.job_name,
        jobType: row.job_type ?? null,
        accountName: row.account_name,
        ranAt: row.ran_at,
        status: row.status,
        message: row.message,
        detail: liveDetail ?? parsedDetail,
    });
});
router.get('/', (req, res) => {
    const { jobId, limit, offset, showRetired = '0' } = req.query;
    const query = req.query;
    const paging = (0, list_query_1.parsePaging)(query);
    const search = (0, list_query_1.textParam)(query.search);
    const status = (0, list_query_1.textParam)(query.status);
    const conditions = [];
    const params = [];
    if (jobId) {
        const parsedJobId = Number(jobId);
        if (!Number.isInteger(parsedJobId) || parsedJobId <= 0) {
            res.status(400).json({ error: '任务 ID 无效，请刷新页面再试' });
            return;
        }
        conditions.push('l.job_id = ?');
        params.push(parsedJobId);
    }
    if (showRetired !== '1') {
        conditions.push('l.retired = 0');
    }
    // 按日查询（北京时间某一天），供签到日历点击精准跳转
    const date = (0, list_query_1.textParam)(query.date);
    if (date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00+08:00`))) {
            res.status(400).json({ error: '日期格式不对，请用 YYYY-MM-DD 格式再试' });
            return;
        }
        const dayStart = new Date(`${date}T00:00:00+08:00`);
        const dayEnd = new Date(dayStart.getTime() + 86400000);
        conditions.push('l.ran_at >= ?', 'l.ran_at < ?');
        params.push(dayStart.toISOString(), dayEnd.toISOString());
    }
    if (status) {
        conditions.push('l.status = ?');
        params.push(status);
    }
    if (search) {
        conditions.push(`(
      COALESCE(j.name, '') LIKE ? ESCAPE '\\'
      OR COALESCE(a.name, '') LIKE ? ESCAPE '\\'
      OR COALESCE(l.message, '') LIKE ? ESCAPE '\\'
    )`);
        const like = `%${(0, list_query_1.escapeLike)(search)}%`;
        params.push(like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const baseSql = `
    FROM job_logs l
    LEFT JOIN jobs j ON l.job_id = j.id
    LEFT JOIN tg_accounts a ON j.account_id = a.id
    ${where}
  `;
    const selectSql = `
    SELECT l.id, l.job_id, l.ran_at, l.status, l.message, l.retired,
           j.name AS job_name, j.job_type,
           a.name AS account_name
    ${baseSql}
    ORDER BY l.ran_at DESC
    LIMIT ? OFFSET ?
  `;
    const toJson = (r) => ({
        id: r.id,
        jobId: r.job_id,
        jobName: r.job_name,
        jobType: r.job_type ?? null,
        accountName: r.account_name,
        ranAt: r.ran_at,
        status: r.status,
        message: r.message,
        retired: r.retired === 1,
    });
    if (!paging) {
        // Legacy limit/offset shape
        const parsedLimit = parsePositiveInt(limit, 50, 200);
        const parsedOffset = parseNonNegativeInt(offset, 0);
        const rows = database_1.db.prepare(selectSql).all(...params, parsedLimit, parsedOffset);
        res.json(rows.map(toJson));
        return;
    }
    const totalRow = database_1.db.prepare(`SELECT COUNT(*) AS total ${baseSql}`).get(...params);
    const rows = database_1.db.prepare(selectSql).all(...params, paging.limit, paging.offset);
    res.json({
        items: rows.map(toJson),
        total: totalRow.total,
        page: paging.page,
        pageSize: paging.pageSize,
    });
});
router.patch('/:id/retire', (req, res) => {
    const id = Number(req.params.id);
    const row = database_1.db.prepare('SELECT retired FROM job_logs WHERE id = ?').get(id);
    if (!row) {
        res.status(404).json({ error: '找不到要操作的内容，可能已被删除，请刷新页面再试' });
        return;
    }
    const newVal = row.retired ? 0 : 1;
    database_1.db.prepare('UPDATE job_logs SET retired = ? WHERE id = ?').run(newVal, id);
    res.json({ retired: newVal === 1 });
});
router.post('/:id/cancel', (req, res) => {
    const logId = Number(req.params.id);
    if ((0, cancellation_1.isJobRunning)(logId)) {
        (0, cancellation_1.cancelJob)(logId);
        res.json({ message: '已发送取消信号，任务即将停止' });
        return;
    }
    // No live process: the row is likely orphaned after a restart. Force-mark a
    // stuck 'running' row as failed so it can be cleared from the UI. (issue #18)
    const row = database_1.db.prepare('SELECT status FROM job_logs WHERE id = ?').get(logId);
    if (!row) {
        res.status(404).json({ error: '找不到要操作的内容，可能已被删除，请刷新页面再试' });
        return;
    }
    if (row.status !== 'running') {
        res.status(404).json({ error: '这条日志对应的任务已不在运行中' });
        return;
    }
    database_1.db.prepare("UPDATE job_logs SET status = 'failed', message = '已强制停止' WHERE id = ?").run(logId);
    res.json({ message: '已强制停止' });
});
exports.default = router;
