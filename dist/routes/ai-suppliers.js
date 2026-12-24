"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const database_1 = require("../db/database");
const secretColumns_1 = require("../db/secretColumns");
const safeFetch_1 = require("../tg/safeFetch");
const router = (0, express_1.Router)();
/** Removes the pinned-default setting when its ai_models row no longer exists. */
function clearDanglingDefaultModel() {
    const pinned = database_1.db.prepare("SELECT value FROM settings WHERE key = 'ai_default_model_id'").get();
    if (!pinned)
        return;
    if (!database_1.db.prepare('SELECT id FROM ai_models WHERE id = ?').get(Number(pinned.value))) {
        database_1.db.prepare("DELETE FROM settings WHERE key = 'ai_default_model_id'").run();
    }
}
const API_KEY_MASK = '********';
const maskKey = (key) => {
    if (!key)
        return '';
    if (key.length <= 8)
        return API_KEY_MASK;
    return key.slice(0, 4) + '****' + key.slice(-4);
};
function isMaskedOrEmptyKey(apiKey, existingPlainKey) {
    if (typeof apiKey !== 'string')
        return true;
    const trimmed = apiKey.trim();
    return !trimmed || trimmed === API_KEY_MASK || trimmed === maskKey(existingPlainKey);
}
function extractModelsFromPayload(payload) {
    const rawList = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload)
            ? payload
            : Array.isArray(payload?.models)
                ? payload.models
                : null;
    if (!rawList)
        return [];
    const ids = new Set();
    for (const item of rawList) {
        let id = '';
        if (typeof item === 'string') {
            id = item.trim();
        }
        else if (item && typeof item === 'object') {
            if (typeof item.id === 'string' && item.id.trim())
                id = item.id.trim();
            else if (typeof item.model === 'string' && item.model.trim())
                id = item.model.trim();
            else if (typeof item.name === 'string' && item.name.trim())
                id = item.name.trim().replace(/^models\//, '');
        }
        if (id)
            ids.add(id);
    }
    return [...ids].sort((a, b) => a.localeCompare(b));
}
function buildModelEndpoints(baseUrl) {
    const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!clean)
        return [];
    if (/\/models$/i.test(clean))
        return [clean];
    const primary = `${clean}/models`;
    let pathname = '';
    try {
        pathname = new URL(clean).pathname.replace(/\/+$/, '');
    }
    catch {
        return [primary];
    }
    return !pathname || pathname === '' ? [primary, `${clean}/v1/models`] : [primary];
}
async function fetchRemoteModels(baseUrl, apiKey, timeoutMs) {
    const endpoints = buildModelEndpoints(baseUrl);
    if (!endpoints.length) {
        throw Object.assign(new Error('请输入接口地址（base_url）'), { status: 400 });
    }
    const useSsrfGuard = process.env.ALLOW_PRIVATE_NETWORK !== '1';
    if (useSsrfGuard) {
        try {
            await (0, safeFetch_1.assertPublicUrl)(endpoints[0]);
        }
        catch {
            throw Object.assign(new Error('接口地址不允许访问内网或格式不合法'), { status: 400 });
        }
    }
    const safeTimeout = Math.min(Math.max(Number(timeoutMs) || 15000, 3000), 30000);
    const headers = { Accept: 'application/json' };
    if (apiKey)
        headers.Authorization = `Bearer ${apiKey}`;
    let lastStatus = 0;
    for (let i = 0; i < endpoints.length; i++) {
        const url = endpoints[i];
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), safeTimeout);
        try {
            const resp = useSsrfGuard
                ? await (0, safeFetch_1.ssrfSafeFetch)(url, { method: 'GET', headers, signal: ctrl.signal })
                : await fetch(url, { method: 'GET', headers, signal: ctrl.signal });
            lastStatus = resp.status;
            if (resp.status === 404 && i < endpoints.length - 1) {
                resp.body?.cancel().catch(() => { });
                continue;
            }
            if (resp.status === 401 || resp.status === 403) {
                resp.body?.cancel().catch(() => { });
                throw Object.assign(new Error(`API 密钥无效或无权访问模型列表（HTTP ${resp.status}）`), { status: 400 });
            }
            if (!resp.ok) {
                resp.body?.cancel().catch(() => { });
                throw Object.assign(new Error(`上游返回异常状态（HTTP ${resp.status}），可能不支持 /models 接口`), { status: 502 });
            }
            const data = await resp.json().catch(() => null);
            if (!data || typeof data !== 'object') {
                throw Object.assign(new Error('接口未返回有效的 JSON 模型列表'), { status: 502 });
            }
            return extractModelsFromPayload(data);
        }
        catch (err) {
            if (err && typeof err === 'object' && 'status' in err)
                throw err;
            if (err instanceof Error && (err.name === 'AbortError' || /abort|timeout/i.test(err.message))) {
                throw Object.assign(new Error(`拉取模型列表超时（${safeTimeout}ms），请检查接口地址或网络`), { status: 504 });
            }
            const msg = err instanceof Error ? err.message : String(err);
            throw Object.assign(new Error(`拉取模型列表失败：${msg}`), { status: 502 });
        }
        finally {
            clearTimeout(timer);
        }
    }
    throw Object.assign(new Error(`上游接口不支持 /models 模型列表查询（HTTP ${lastStatus || 404}）`), { status: 502 });
}
function insertModelsBatch(supplierId, modelIds) {
    const cleanIds = [...new Set((Array.isArray(modelIds) ? modelIds : [])
        .map(x => (typeof x === 'string' ? x.trim() : ''))
        .filter(Boolean))];
    if (!cleanIds.length)
        return 0;
    const existingRows = database_1.db.prepare('SELECT model_id FROM ai_models WHERE supplier_id = ?').all(supplierId);
    const existingSet = new Set(existingRows.map(r => r.model_id));
    const ins = database_1.db.prepare('INSERT INTO ai_models (supplier_id, model_id, label) VALUES (?, ?, NULL)');
    let added = 0;
    database_1.db.transaction(() => {
        for (const mid of cleanIds) {
            if (existingSet.has(mid))
                continue;
            ins.run(supplierId, mid);
            existingSet.add(mid);
            added++;
        }
    })();
    return added;
}
function listAll() {
    const suppliers = database_1.db.prepare('SELECT * FROM ai_suppliers ORDER BY id').all();
    const models = database_1.db.prepare('SELECT * FROM ai_models ORDER BY id').all();
    return suppliers.map(s => ({ ...s, api_key: maskKey((0, secretColumns_1.decryptSecret)(s.api_key) ?? ''), models: models.filter(m => m.supplier_id === s.id) }));
}
router.get('/', (_req, res) => {
    res.json(listAll());
});
router.post('/fetch-models', async (req, res) => {
    const { id, base_url, api_key = '', timeout_ms } = req.body ?? {};
    let targetBaseUrl = typeof base_url === 'string' ? base_url.trim() : '';
    let plainKey = typeof api_key === 'string' ? api_key.trim() : '';
    let resolvedTimeout = timeout_ms;
    if (id !== undefined && id !== null && id !== '') {
        const existing = database_1.db.prepare('SELECT * FROM ai_suppliers WHERE id = ?').get(Number(id));
        if (!existing) {
            res.status(404).json({ error: 'AI 服务商不存在，可能已被删除，请刷新页面再试' });
            return;
        }
        if (!targetBaseUrl)
            targetBaseUrl = existing.base_url;
        const urlChanged = targetBaseUrl.replace(/\/+$/, '') !== String(existing.base_url || '').replace(/\/+$/, '');
        const existingPlainKey = (0, secretColumns_1.decryptSecret)(existing.api_key) ?? '';
        if (isMaskedOrEmptyKey(api_key, existingPlainKey)) {
            if (urlChanged && existingPlainKey) {
                res.status(400).json({ error: '修改接口地址（base_url）时，请重新填写 API 密钥' });
                return;
            }
            plainKey = existingPlainKey;
        }
        if (resolvedTimeout === undefined)
            resolvedTimeout = existing.timeout_ms;
    }
    try {
        const models = await fetchRemoteModels(targetBaseUrl, plainKey, resolvedTimeout);
        res.json({ models });
    }
    catch (err) {
        const status = err && typeof err === 'object' && typeof err.status === 'number' ? err.status : 502;
        res.status(status).json({ error: err instanceof Error ? err.message : '拉取模型列表失败' });
    }
});
router.post('/', async (req, res) => {
    const { name, base_url, api_key = '', timeout_ms = 25000, models } = req.body ?? {};
    if (typeof name !== 'string' || typeof base_url !== 'string' || !name.trim() || !base_url.trim()) {
        res.status(400).json({ error: '请输入名称和接口地址（base_url）' });
        return;
    }
    if (process.env.ALLOW_PRIVATE_NETWORK !== '1') {
        try {
            await (0, safeFetch_1.assertPublicUrl)(base_url.trim());
        }
        catch {
            res.status(400).json({ error: '接口地址不允许访问内网或格式不合法' });
            return;
        }
    }
    const parsedTimeout = Number(timeout_ms);
    const safeTimeout = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? Math.floor(parsedTimeout) : 25000;
    const plainKey = typeof api_key === 'string' ? api_key.trim() : '';
    const { lastInsertRowid } = database_1.db.prepare('INSERT INTO ai_suppliers (name, base_url, api_key, timeout_ms) VALUES (?, ?, ?, ?)').run(name.trim(), base_url.trim(), (0, secretColumns_1.encryptSecret)(plainKey), safeTimeout);
    insertModelsBatch(Number(lastInsertRowid), models);
    const created = database_1.db.prepare('SELECT * FROM ai_suppliers WHERE id = ?').get(lastInsertRowid);
    const createdModels = database_1.db.prepare('SELECT * FROM ai_models WHERE supplier_id = ? ORDER BY id').all(lastInsertRowid);
    res.json({ ...created, api_key: maskKey(plainKey), models: createdModels });
});
router.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = database_1.db.prepare('SELECT * FROM ai_suppliers WHERE id = ?').get(id);
    if (!existing) {
        res.status(404).json({ error: 'AI 服务商不存在，可能已被删除，请刷新页面再试' });
        return;
    }
    const { name, base_url, api_key, timeout_ms } = req.body ?? {};
    if (name !== undefined && typeof name !== 'string') {
        res.status(400).json({ error: '名称格式不对' });
        return;
    }
    if (base_url !== undefined && typeof base_url !== 'string') {
        res.status(400).json({ error: '接口地址格式不对' });
        return;
    }
    const nextBaseUrl = typeof base_url === 'string' && base_url.trim() ? base_url.trim() : existing.base_url;
    const urlChanged = nextBaseUrl.replace(/\/+$/, '') !== String(existing.base_url || '').replace(/\/+$/, '');
    if (urlChanged && process.env.ALLOW_PRIVATE_NETWORK !== '1') {
        try {
            await (0, safeFetch_1.assertPublicUrl)(nextBaseUrl);
        }
        catch {
            res.status(400).json({ error: '接口地址不允许访问内网或格式不合法' });
            return;
        }
    }
    const parsedTimeout = Number(timeout_ms);
    const safeTimeout = timeout_ms !== undefined && Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? Math.floor(parsedTimeout)
        : existing.timeout_ms;
    const existingPlainKey = (0, secretColumns_1.decryptSecret)(existing.api_key) ?? '';
    const isMaskedOrEmpty = isMaskedOrEmptyKey(api_key, existingPlainKey);
    if (urlChanged && isMaskedOrEmpty && existingPlainKey) {
        res.status(400).json({ error: '修改接口地址（base_url）时，请重新填写 API 密钥' });
        return;
    }
    const nextPlainKey = !isMaskedOrEmpty ? api_key.trim() : existingPlainKey;
    database_1.db.prepare('UPDATE ai_suppliers SET name = ?, base_url = ?, api_key = ?, timeout_ms = ? WHERE id = ?').run(name?.trim() || existing.name, nextBaseUrl, (0, secretColumns_1.encryptSecret)(nextPlainKey), safeTimeout, id);
    const updated = database_1.db.prepare('SELECT * FROM ai_suppliers WHERE id = ?').get(id);
    res.json({ ...updated, api_key: maskKey(nextPlainKey) });
});
router.delete('/:id', (req, res) => {
    database_1.db.prepare('DELETE FROM ai_suppliers WHERE id = ?').run(Number(req.params.id));
    clearDanglingDefaultModel();
    res.json({ ok: true });
});
router.post('/:id/fetch-models', async (req, res) => {
    const supplierId = Number(req.params.id);
    const existing = database_1.db.prepare('SELECT * FROM ai_suppliers WHERE id = ?').get(supplierId);
    if (!existing) {
        res.status(404).json({ error: 'AI 服务商不存在，可能已被删除，请刷新页面再试' });
        return;
    }
    const plainKey = (0, secretColumns_1.decryptSecret)(existing.api_key) ?? '';
    try {
        const models = await fetchRemoteModels(existing.base_url, plainKey, existing.timeout_ms);
        res.json({ models });
    }
    catch (err) {
        const status = err && typeof err === 'object' && typeof err.status === 'number' ? err.status : 502;
        res.status(status).json({ error: err instanceof Error ? err.message : '拉取模型列表失败' });
    }
});
router.post('/:id/models/batch', (req, res) => {
    const supplierId = Number(req.params.id);
    if (!database_1.db.prepare('SELECT id FROM ai_suppliers WHERE id = ?').get(supplierId)) {
        res.status(404).json({ error: 'AI 服务商不存在，可能已被删除，请刷新页面再试' });
        return;
    }
    const modelIds = req.body?.model_ids;
    if (!Array.isArray(modelIds) || !modelIds.length) {
        res.status(400).json({ error: '请至少选择一个模型' });
        return;
    }
    const added = insertModelsBatch(supplierId, modelIds);
    const models = database_1.db.prepare('SELECT * FROM ai_models WHERE supplier_id = ? ORDER BY id').all(supplierId);
    res.json({ added, models });
});
router.post('/:id/models', (req, res) => {
    const supplierId = Number(req.params.id);
    const { model_id, label } = req.body ?? {};
    const cleanId = typeof model_id === 'string' ? model_id.trim() : '';
    if (!cleanId) {
        res.status(400).json({ error: '请选择模型（model_id）' });
        return;
    }
    if (!database_1.db.prepare('SELECT id FROM ai_suppliers WHERE id = ?').get(supplierId)) {
        res.status(404).json({ error: 'AI 服务商不存在，可能已被删除，请刷新页面再试' });
        return;
    }
    const dup = database_1.db.prepare('SELECT * FROM ai_models WHERE supplier_id = ? AND model_id = ?').get(supplierId, cleanId);
    if (dup) {
        res.json(dup);
        return;
    }
    const { lastInsertRowid } = database_1.db.prepare('INSERT INTO ai_models (supplier_id, model_id, label) VALUES (?, ?, ?)').run(supplierId, cleanId, label?.trim() || null);
    res.json(database_1.db.prepare('SELECT * FROM ai_models WHERE id = ?').get(lastInsertRowid));
});
router.delete('/:id/models/:modelId', (req, res) => {
    database_1.db.prepare('DELETE FROM ai_models WHERE id = ? AND supplier_id = ?').run(Number(req.params.modelId), Number(req.params.id));
    clearDanglingDefaultModel();
    res.json({ ok: true });
});
exports.default = router;
