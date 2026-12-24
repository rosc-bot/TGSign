"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SENSITIVE_SETTING_KEYS = exports.EXPORT_EXCLUDED_SETTINGS = void 0;
exports.exportRequiresEncryption = exportRequiresEncryption;
exports.clearDanglingProxyRefs = clearDanglingProxyRefs;
const express_1 = require("express");
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const database_1 = require("../db/database");
const exportCrypto_1 = require("../db/exportCrypto");
const secretColumns_1 = require("../db/secretColumns");
const scheduler_1 = require("../scheduler");
const scheduler_utils_1 = require("../scheduler-utils");
const cancellation_1 = require("../jobs/cancellation");
const liveClient_1 = require("../tg/liveClient");
const tgAuth_1 = require("../auth/tgAuth");
const settings_1 = require("./settings");
const credentials_1 = require("../auth/credentials");
const passkeyStore_1 = require("../tg/passkeyStore");
const accountAttributes_1 = require("../db/accountAttributes");
const importLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: '导入操作太频繁，请稍后再试' },
});
// Admin/JWT secrets are instance-local and must never travel in a backup.
exports.EXPORT_EXCLUDED_SETTINGS = new Set([
    'admin_password_hash',
    'admin_username',
    'jwt_secret',
    'token_epoch',
    // References an instance-local ai_models row id; meaningless after import
    'ai_default_model_id',
]);
const IMPORT_ALLOWED_SETTINGS = new Set([
    ...settings_1.ALLOWED_KEYS,
    'ua_presets',
    'cf_tuning',
    'proxy_providers',
    'emby_device_ids',
    'emby_device_names',
    'ai_api_key',
    'cf_cloak_keys',
    'webshare_api_key',
    'tg_app_clients',
    'cf_browser_lang',
]);
// Settings whose presence forces the export to be encrypted. Proxy entries carry their
// credentials in the URL, and a provider entry carries the seller's API token.
exports.SENSITIVE_SETTING_KEYS = [
    'default_tg_api_hash',
    'proxies',
    'proxy_providers',
    'webshare_api_key',
    'ai_api_key',
    'cf_cloak_keys',
    // Whoever holds the notification bot's token can act as that bot
    'notify_bot_token',
];
// Config keys that carry a credential (e.g. Emby login) inside a job/template config blob.
const SENSITIVE_CONFIG_KEYS = ['password', 'username'];
/** True if a job/template config JSON string carries a credential field. */
function configHasSecret(config) {
    if (!config)
        return false;
    const parsed = (0, scheduler_utils_1.parseConfigObject)(config);
    if (SENSITIVE_CONFIG_KEYS.some((k) => Boolean(parsed?.[k])))
        return true;
    if (Array.isArray(parsed?.accounts) && parsed.accounts.some((a) => SENSITIVE_CONFIG_KEYS.some((k) => Boolean(a?.[k]))))
        return true;
    return false;
}
// Encryption is mandatory when the payload carries any credential-bearing field:
// session strings, API keys, per-account API hashes, sensitive settings, or an
// Emby username/password embedded in a job/template config.
function exportRequiresEncryption(payload) {
    return (payload.accounts.some((a) => a.sessionString || a.apiHash || a.passkey?.privateKeyPem) ||
        (payload.aiSuppliers ?? []).some((s) => s.apiKey) ||
        exports.SENSITIVE_SETTING_KEYS.some((k) => Boolean(payload.settings?.[k])) ||
        (payload.jobs ?? []).some((j) => configHasSecret(j.config)) ||
        (payload.templates ?? []).some((t) => configHasSecret(t.config)));
}
const router = (0, express_1.Router)();
/** Ids of the proxies currently configured, for validating references against. */
function configuredProxyIds() {
    const row = database_1.db.prepare("SELECT value FROM settings WHERE key = 'proxies'").get();
    try {
        const list = JSON.parse(row?.value ?? '[]');
        return new Set(list.map((p) => p.id).filter((id) => !!id));
    }
    catch {
        return new Set();
    }
}
/**
 * Drops proxy references that point at proxies this instance does not have: the account
 * column, and the `proxyId` inside job and template configs. Returns how many were
 * cleared. A dangling reference is worse than none, because it silently resolves to no
 * proxy at all instead of the one the job was set up with.
 */
function clearDanglingProxyRefs() {
    const known = configuredProxyIds();
    let cleared = 0;
    const accounts = database_1.db
        .prepare("SELECT id, proxy_id FROM tg_accounts WHERE proxy_id IS NOT NULL AND proxy_id != ''")
        .all();
    for (const a of accounts) {
        if (known.has(a.proxy_id))
            continue;
        database_1.db.prepare('UPDATE tg_accounts SET proxy_id = NULL WHERE id = ?').run(a.id);
        cleared++;
    }
    for (const table of ['jobs', 'job_templates']) {
        const rows = database_1.db
            .prepare(`SELECT id, config FROM ${table} WHERE config IS NOT NULL AND config LIKE '%proxyId%'`)
            .all();
        for (const row of rows) {
            let cfg;
            try {
                const parsed = JSON.parse(row.config);
                cfg = typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
            }
            catch {
                continue;
            }
            const proxyId = cfg?.proxyId;
            if (typeof proxyId !== 'string' || !proxyId || known.has(proxyId))
                continue;
            delete cfg.proxyId;
            database_1.db.prepare(`UPDATE ${table} SET config = ? WHERE id = ?`).run(JSON.stringify(cfg), row.id);
            cleared++;
        }
    }
    return cleared;
}
router.post('/export', (req, res) => {
    const { secret } = req.body;
    const accounts = database_1.db.prepare('SELECT * FROM tg_accounts ORDER BY id').all()
        // The backup has its own encryption; the at-rest key must not be needed to restore it
        .map(secretColumns_1.decryptAccountRow);
    const templates = database_1.db.prepare('SELECT * FROM job_templates ORDER BY id').all();
    const jobs = database_1.db.prepare('SELECT * FROM jobs ORDER BY id').all();
    const aiSuppliers = database_1.db.prepare('SELECT * FROM ai_suppliers ORDER BY id').all();
    const aiModels = database_1.db.prepare('SELECT * FROM ai_models ORDER BY id').all();
    const settings = database_1.db.prepare('SELECT key, value FROM settings').all();
    const accountIdToIndex = new Map(accounts.map((a, i) => [a.id, i]));
    const templateIdToIndex = new Map(templates.map((t, i) => [t.id, i]));
    const supplierIdToIndex = new Map(aiSuppliers.map((s, i) => [s.id, i]));
    const payload = {
        version: '1',
        exportedAt: new Date().toISOString(),
        accounts: accounts.map(a => ({
            name: a.name,
            phoneNumber: a.phone_number,
            apiId: a.api_id,
            apiHash: a.api_hash,
            sessionString: a.session_string,
            authStatus: a.auth_status,
            proxyId: a.proxy_id ?? null,
            disabled: Boolean(a.disabled),
            appClientId: a.app_client_id ?? null,
            passkey: (0, passkeyStore_1.parseStoredPasskey)(a.passkey),
            additionalAttributes: (0, accountAttributes_1.parseAttributes)(a.additional_attributes),
        })),
        templates: templates.map(t => ({
            name: t.name,
            jobType: t.job_type,
            botUsername: t.bot_username,
            timezone: t.timezone,
            replyTimeoutMs: t.reply_timeout_ms,
            retryMax: t.retry_max,
            config: t.config,
            startCommand: t.start_command,
            checkinButton: t.checkin_button,
            runEveryDays: t.run_every_days ?? 1,
            runEveryDaysMax: t.run_every_days_max ?? null,
        })),
        jobs: jobs.map(j => ({
            accountIndex: j.account_id != null ? (accountIdToIndex.get(j.account_id) ?? null) : null,
            templateIndex: j.template_id != null ? (templateIdToIndex.get(j.template_id) ?? null) : null,
            name: j.name,
            jobType: j.job_type,
            botUsername: j.bot_username,
            scheduleWindowStart: j.schedule_window_start,
            scheduleWindowEnd: j.schedule_window_end,
            timezone: j.timezone,
            replyTimeoutMs: j.reply_timeout_ms,
            retryMax: j.retry_max,
            enabled: j.enabled === 1,
            config: j.config,
            startCommand: j.start_command,
            checkinButton: j.checkin_button,
            runEveryDays: j.run_every_days ?? 1,
            runEveryDaysMax: j.run_every_days_max ?? null,
            lastSuccessAt: j.last_success_at ?? null,
        })),
        aiSuppliers: aiSuppliers.map(s => ({
            name: s.name,
            baseUrl: s.base_url,
            apiKey: (0, secretColumns_1.decryptSecret)(s.api_key) ?? '',
            timeoutMs: s.timeout_ms,
        })),
        aiModels: aiModels
            .filter(m => supplierIdToIndex.has(m.supplier_id))
            .map(m => ({
            supplierIndex: supplierIdToIndex.get(m.supplier_id),
            modelId: m.model_id,
            label: m.label,
        })),
        settings: Object.fromEntries(settings
            // Passkeys now live on the account row (exported per-account above), never as a
            // setting. Exclude the legacy blob in case an un-migrated DB still holds it.
            .filter(s => !exports.EXPORT_EXCLUDED_SETTINGS.has(s.key) && s.key !== accountAttributes_1.LEGACY_PASSKEY_STORE_KEY)
            .map(s => [s.key, s.value])),
    };
    const hasSecrets = exportRequiresEncryption(payload);
    if (hasSecrets && !secret) {
        res.status(400).json({
            error: '导出内容包含敏感凭据（会话字符串/API 密钥），请设置一个加密密钥再导出',
            code: 'SECRET_REQUIRED',
        });
        return;
    }
    if (secret) {
        res.json((0, exportCrypto_1.encryptPayload)(JSON.stringify(payload), secret));
    }
    else {
        res.json(payload);
    }
});
router.post('/import', importLimiter, async (req, res) => {
    try {
        let { data, mode, secret, forceReauth = true, confirmPassword } = req.body ?? {};
        if (secret !== undefined && typeof secret !== 'string') {
            res.status(400).json({ error: '解密密钥格式不对' });
            return;
        }
        if (data && data.encrypted === true) {
            if (!secret) {
                res.status(400).json({ error: '这份备份已加密，请输入解密密钥' });
                return;
            }
            try {
                data = JSON.parse((0, exportCrypto_1.decryptPayload)(data, secret));
            }
            catch {
                res.status(400).json({ error: '加密密钥不正确，或备份文件已损坏，请核对后重试', code: 'WRONG_SECRET' });
                return;
            }
        }
        const payload = data;
        if (!payload || payload.version !== '1') {
            res.status(400).json({ error: '导出文件无效或格式不受支持，请确认文件来源' });
            return;
        }
        if (!Array.isArray(payload.accounts) || !Array.isArray(payload.jobs)) {
            res.status(400).json({ error: '导出文件不完整：缺少账号或任务数据' });
            return;
        }
        if (mode === 'replace') {
            if (typeof confirmPassword !== 'string' || !confirmPassword) {
                res.status(400).json({ error: '覆盖模式导入需要输入当前密码确认', code: 'CONFIRM_REQUIRED' });
                return;
            }
            const stored = (0, credentials_1.getStoredCredentials)();
            // With no stored hash and no ADMIN_PASSWORD, the old fallback compared the input against
            // the hash of the empty string, so an empty confirmPassword passed. Refuse outright
            // instead: there is nothing to check against, and a wipe is not the place to fail open.
            const envPassword = process.env.ADMIN_PASSWORD;
            const valid = stored.passwordHash
                ? await (0, credentials_1.verifyPassword)(confirmPassword, stored.passwordHash)
                : envPassword
                    ? (0, credentials_1.timingSafeCompare)((0, credentials_1.legacyHashPassword)(confirmPassword), (0, credentials_1.legacyHashPassword)(envPassword))
                    : false;
            if (!valid) {
                res.status(401).json({ error: '密码不正确', code: 'WRONG_PASSWORD' });
                return;
            }
            (0, cancellation_1.cancelAllJobs)();
            await (0, liveClient_1.destroyAllLiveClients)();
            await (0, tgAuth_1.cancelAllPendingAuth)();
        }
        const results = { accountsImported: 0, accountsSkipped: 0, templatesImported: 0, jobsImported: 0, aiSuppliersImported: 0, aiModelsImported: 0, settingsUpdated: 0, proxyRefsCleared: 0 };
        try {
            database_1.db.transaction(() => {
                if (mode === 'replace') {
                    // FK order: models -> suppliers, jobs -> templates/accounts
                    database_1.db.prepare('DELETE FROM ai_models').run();
                    database_1.db.prepare('DELETE FROM ai_suppliers').run();
                    database_1.db.prepare('DELETE FROM jobs').run();
                    database_1.db.prepare('DELETE FROM job_templates').run();
                    database_1.db.prepare('DELETE FROM tg_message_cache').run();
                    database_1.db.prepare('DELETE FROM tg_dialog_cache').run();
                    database_1.db.prepare('DELETE FROM tg_accounts').run();
                    // The pinned default references a wiped ai_models row id
                    database_1.db.prepare("DELETE FROM settings WHERE key = 'ai_default_model_id'").run();
                }
                // Import accounts and build accountIndex -> new db id mapping
                const accountIndexToId = new Map();
                for (let i = 0; i < payload.accounts.length; i++) {
                    const a = payload.accounts[i];
                    if (mode === 'merge') {
                        const existing = database_1.db.prepare('SELECT id FROM tg_accounts WHERE phone_number = ?').get(a.phoneNumber);
                        if (existing) {
                            accountIndexToId.set(i, existing.id);
                            results.accountsSkipped++;
                            continue;
                        }
                    }
                    const result = database_1.db.prepare(`INSERT INTO tg_accounts (name, phone_number, api_id, api_hash, session_string, auth_status, proxy_id, disabled, app_client_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.name, a.phoneNumber, a.apiId, (0, secretColumns_1.encryptSecret)(a.apiHash), (0, secretColumns_1.encryptSecret)(forceReauth ? null : (a.sessionString ?? null)), forceReauth ? 'unauthenticated' : (a.authStatus ?? 'unauthenticated'), a.proxyId ?? null, a.disabled ? 1 : 0, a.appClientId ?? null);
                    const newAccountId = result.lastInsertRowid;
                    accountIndexToId.set(i, newAccountId);
                    // Restore the passkey secret under the new account id so passkey login still works
                    // after import (even when force-reauth clears the session string).
                    const pk = (0, passkeyStore_1.importedPasskeyFor)(a);
                    if (pk)
                        (0, passkeyStore_1.savePasskeySecret)({ ...pk, accountId: newAccountId });
                    // Restore the generic attributes bag.
                    const attrs = (0, accountAttributes_1.foldImportedAttributes)(a);
                    if (attrs)
                        (0, accountAttributes_1.writeAttributes)(newAccountId, attrs);
                    results.accountsImported++;
                }
                // Import templates and build templateIndex -> new db id mapping
                const templateIndexToId = new Map();
                if (Array.isArray(payload.templates)) {
                    for (let i = 0; i < payload.templates.length; i++) {
                        const t = payload.templates[i];
                        if (mode === 'merge') {
                            const existing = database_1.db.prepare('SELECT id FROM job_templates WHERE name = ?').get(t.name);
                            if (existing) {
                                templateIndexToId.set(i, existing.id);
                                continue;
                            }
                        }
                        const normTplCfg = t.config != null ? JSON.stringify((0, scheduler_utils_1.sanitizeJobConfig)(t.config)) : null;
                        const result = database_1.db.prepare(`INSERT INTO job_templates
             (name, job_type, bot_username, timezone, reply_timeout_ms, retry_max, config, start_command, checkin_button, run_every_days, run_every_days_max)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(t.name, t.jobType ?? 'checkin', t.botUsername ?? '', t.timezone ?? '', t.replyTimeoutMs ?? 40000, t.retryMax ?? 5, normTplCfg, t.startCommand ?? '/start', t.checkinButton ?? '签到', Math.max(1, Math.floor(Number(t.runEveryDays ?? 1)) || 1), t.runEveryDaysMax ?? null);
                        templateIndexToId.set(i, result.lastInsertRowid);
                        results.templatesImported++;
                    }
                }
                // Import jobs
                for (const j of payload.jobs) {
                    const resolvedAccountId = j.accountIndex != null ? (accountIndexToId.get(j.accountIndex) ?? null) : null;
                    const resolvedTemplateId = j.templateIndex != null ? (templateIdToId.get(j.templateIndex) ?? null) : null;
                    const winStart = Number(j.scheduleWindowStart ?? 1400);
                    const winEnd = Number(j.scheduleWindowEnd ?? 1600);
                    if (!(0, scheduler_utils_1.isValidWindow)(winStart, winEnd)) {
                        throw new Error(`任务 "${j.name ?? '未命名'}" 的调度时间窗无效（${winStart}-${winEnd}）`);
                    }
                    const normJobCfg = j.config != null ? JSON.stringify((0, scheduler_utils_1.sanitizeJobConfig)(j.config)) : null;
                    database_1.db.prepare(`INSERT INTO jobs
           (account_id, template_id, name, job_type, bot_username, schedule_window_start, schedule_window_end,
            timezone, reply_timeout_ms, retry_max, enabled, config, start_command, checkin_button, run_every_days, run_every_days_max, last_success_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(resolvedAccountId, resolvedTemplateId, j.name, j.jobType ?? 'checkin', j.botUsername ?? '', winStart, winEnd, j.timezone ?? '', j.replyTimeoutMs ?? 40000, j.retryMax ?? 5, j.enabled ? 1 : 0, normJobCfg, j.startCommand ?? '/start', j.checkinButton ?? '签到', Math.max(1, Math.floor(Number(j.runEveryDays ?? 1)) || 1), j.runEveryDaysMax ?? null, j.lastSuccessAt ?? null);
                    results.jobsImported++;
                }
                // Import AI suppliers and build supplierIndex -> new db id mapping
                const supplierIndexToId = new Map();
                if (Array.isArray(payload.aiSuppliers)) {
                    for (let i = 0; i < payload.aiSuppliers.length; i++) {
                        const s = payload.aiSuppliers[i];
                        if (mode === 'merge') {
                            const existing = database_1.db.prepare('SELECT id FROM ai_suppliers WHERE name = ?').get(s.name);
                            if (existing) {
                                supplierIndexToId.set(i, existing.id);
                                continue;
                            }
                        }
                        const result = database_1.db.prepare('INSERT INTO ai_suppliers (name, base_url, api_key, timeout_ms) VALUES (?, ?, ?, ?)').run(s.name, s.baseUrl, (0, secretColumns_1.encryptSecret)(s.apiKey), s.timeoutMs ?? 25000);
                        supplierIndexToId.set(i, result.lastInsertRowid);
                        results.aiSuppliersImported++;
                    }
                }
                // Import AI models
                if (Array.isArray(payload.aiModels)) {
                    for (const m of payload.aiModels) {
                        const resolvedSupplierId = supplierIndexToId.get(m.supplierIndex);
                        if (resolvedSupplierId == null)
                            continue;
                        database_1.db.prepare('INSERT INTO ai_models (supplier_id, model_id, label) VALUES (?, ?, ?)').run(resolvedSupplierId, m.modelId, m.label ?? null);
                        results.aiModelsImported++;
                    }
                }
                // Merge settings -- never let a backup overwrite instance-local admin/JWT secrets
                if (payload.settings && typeof payload.settings === 'object') {
                    const stmt = database_1.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
                    for (const [key, value] of Object.entries(payload.settings)) {
                        if (exports.EXPORT_EXCLUDED_SETTINGS.has(key))
                            continue;
                        // Never merge a legacy raw passkey blob: passkeys live on the account row now,
                        // and an older backup's blob carries stale account ids.
                        if (key === accountAttributes_1.LEGACY_PASSKEY_STORE_KEY)
                            continue;
                        if (key.startsWith('migration:') || !IMPORT_ALLOWED_SETTINGS.has(key))
                            continue;
                        if (typeof value === 'string') {
                            stmt.run(key, value);
                            results.settingsUpdated++;
                        }
                    }
                }
                // A proxy reference is an id that only means something next to the proxy list it came
                // from: a backup taken without proxies, or one imported into an instance with its own,
                // leaves accounts and jobs pointing at nothing. That reads as "no proxy" at run time
                // rather than as an error, so the dangling references are cleared here and counted.
                results.proxyRefsCleared = clearDanglingProxyRefs();
            })();
        }
        catch (err) {
            console.error('[data] import transaction failed:', err);
            const msg = err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)
                ? err.message
                : '备份数据格式不正确或写入失败，请核对文件内容';
            res.status(400).json({ error: `导入失败：${msg}` });
            return;
        }
        (0, scheduler_1.refreshScheduler)();
        res.json({ message: '导入完成', ...results });
    }
    catch (err) {
        console.error('[data] import error:', err);
        res.status(500).json({ error: '导入处理异常，请查看容器日志' });
    }
});
exports.default = router;
