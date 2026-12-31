"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EmbywatchError = void 0;
exports.normalizeEmbyAccounts = normalizeEmbyAccounts;
exports.normalizeServerUrls = normalizeServerUrls;
exports.testEmbyConnection = testEmbyConnection;
exports.runEmbywatch = runEmbywatch;
class EmbywatchError extends Error {
    constructor(message, log) {
        super(message);
        this.name = 'EmbywatchError';
        this.log = log;
    }
}
exports.EmbywatchError = EmbywatchError;
function normalizeEmbyAccounts(config) {
    const out = [];
    const seen = new Set();
    const pushAcc = (username, password) => {
        const u = String(username ?? '').trim();
        const p = String(password ?? '');
        if (!u || !p)
            return;
        if (seen.has(u))
            return;
        seen.add(u);
        out.push({ username: u, password: p });
    };
    if (Array.isArray(config?.accounts) && config.accounts.length > 0) {
        for (const a of config.accounts) {
            pushAcc(a?.username, a?.password);
        }
    }
    if (out.length === 0) {
        pushAcc(config?.username, config?.password);
    }
    return out;
}

// 多线路：主地址（botUsername）+ config.serverUrls 备用线路，按顺序尝试。
// 兼容 routes: [{url}] 写法；去重、去尾斜杠，只保留 http(s) 地址。
function normalizeServerUrls(serverUrl, config) {
    const out = [];
    const seen = new Set();
    const push = (v) => {
        const raw = typeof v === 'string' ? v : (v && typeof v === 'object' ? v.url : '');
        const u = String(raw ?? '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\//i.test(u))
            return;
        const key = u.toLowerCase();
        if (seen.has(key))
            return;
        seen.add(key);
        out.push(u);
    };
    push(serverUrl);
    if (Array.isArray(config?.serverUrls))
        config.serverUrls.forEach(push);
    if (Array.isArray(config?.routes))
        config.routes.forEach(push);
    return out;
}
const undici_1 = require("undici");
const node_crypto_1 = require("node:crypto");
const node_dns_1 = require("node:dns");
const database_1 = require("../db/database");
const checkin_1 = require("./checkin");
// Per-username cache of the expanded device name. Persisting it keeps random
// tokens (e.g. {word:4}) stable across runs; we only re-expand when the template
// changes (captured by `sig`). Keyed by Emby username since {username} varies.
const DEVICE_NAMES_KEY = 'emby_device_names';
function readDeviceNames() {
    try {
        const row = database_1.db.prepare('SELECT value FROM settings WHERE key = ?').get(DEVICE_NAMES_KEY);
        if (!row?.value)
            return {};
        return JSON.parse(row.value);
    }
    catch {
        return {};
    }
}
function saveDeviceName(username, entry) {
    const map = readDeviceNames();
    map[username] = entry;
    database_1.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(DEVICE_NAMES_KEY, JSON.stringify(map));
}
// Expand template variables in the device name. {username} is the Emby account
// username for the job; random tokens ({word:N}, {num:N}, {alpha:N}, {uuid})
// come from expandCommand. The expanded value is persisted per username so random
// tokens stay stable across runs, and is only re-rolled when the template changes.
function resolveDeviceName(template, username, serverUrl) {
    if (!template.includes('{'))
        return template;
    const sig = template;
    const map = readDeviceNames();
    const key = serverUrl ? `${String(serverUrl).replace(/\/$/, '')}|${username ?? ''}` : username;
    const cached = map[key] ?? (serverUrl ? map[username] : undefined);
    if (cached && cached.sig === sig) {
        if (serverUrl && !map[key])
            saveDeviceName(key, cached);
        return cached.deviceName;
    }
    const deviceName = (0, checkin_1.expandCommand)(template, { username });
    saveDeviceName(key, { sig, deviceName });
    return deviceName;
}
// Per-job persistent random DeviceId. Stored in the job config (`deviceId`)
// when present; otherwise generated once and kept in settings keyed by
// server+username so it stays stable across runs (a fresh ID every run, or a
// literal like "Windows"/"Android", reads as a script in the Emby dashboard).
const DEVICE_IDS_KEY = 'emby_device_ids';
function validDeviceId(v) {
    return typeof v === 'string' && (/^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/.test(v.trim()) || v.trim() === 'Windows') ? v.trim() : undefined;
}
function resolveDeviceId(configured, serverUrl, username, deviceSuffix) {
    let base = validDeviceId(configured);
    if (!base) {
        const key = `${String(serverUrl ?? '').replace(/\/$/, '')}|${username ?? ''}`;
        let map = {};
        try {
            const row = database_1.db.prepare('SELECT value FROM settings WHERE key = ?').get(DEVICE_IDS_KEY);
            if (row?.value)
                map = JSON.parse(row.value);
        }
        catch { map = {}; }
        base = validDeviceId(map[key]);
        if (!base) {
            base = (0, node_crypto_1.randomUUID)();
            map[key] = base;
            try {
                database_1.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(DEVICE_IDS_KEY, JSON.stringify(map));
            }
            catch { /* persistence is best-effort; config-stored IDs are the norm */ }
        }
    }
    return deviceSuffix ? `${base}-${deviceSuffix}` : base;
}
// Forces IPv4-only DNS resolution so Happy Eyeballs doesn't waste the connect
// timeout on broken IPv6 routes in container environments.
const ipv4Agent = new undici_1.Agent({
    connect: { lookup: (hostname, opts, cb) => (0, node_dns_1.lookup)(hostname, { ...opts, family: 4 }, cb) },
});
// One dispatcher per proxy URL, reused for the life of the process. A fresh ProxyAgent
// per request leaves its keep-alive sockets open until they time out, so a long watch
// session paid a new tunnel handshake every call and dragged RSS up with it. The map is
// bounded by the number of configured proxies.
const proxyAgents = new Map();
function dispatcherFor(proxyUrl) {
    if (!proxyUrl)
        return ipv4Agent;
    let agent = proxyAgents.get(proxyUrl);
    if (!agent) {
        agent = new undici_1.ProxyAgent(proxyUrl);
        proxyAgents.set(proxyUrl, agent);
    }
    return agent;
}
const DEFAULT_UA = 'HillsLite/1.7.2';
// Progress heartbeat interval jittered per beat (25-35s) instead of a metronomic 30s.
function nextProgressWaitS(remainingS) {
    return Math.min(25 + Math.random() * 10, remainingS);
}
// Randomised watch length: configured duration ±30%.
function jitteredDurationS(playDuration) {
    return Math.max(1, Math.floor(playDuration * (0.7 + Math.random() * 0.6)));
}
// Random start position within the first 20% of the item.
function randomStartS(runtimeSeconds) {
    return runtimeSeconds > 0 ? Math.floor(runtimeSeconds * Math.random() * 0.2) : 0;
}
// Real Watch pace assumed (~4 Mbps) when the server exposes neither a file size
// nor a bitrate, so streaming still happens instead of being skipped.
const ASSUMED_BYTES_PER_SECOND = 500000;
// Emby uses 100-nanosecond ticks (same as .NET TimeSpan)
const TICKS_PER_SECOND = 10000000;
function getSetting(key) {
    const row = database_1.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row?.value;
}
// Job cancellation. The runner reports a job as "已取消" only when the error
// message is exactly this, so every abort path must surface it.
const CANCELLED = '任务已取消';
function throwIfAborted(signal) {
    if (signal?.aborted)
        throw new Error(CANCELLED);
}
/** setTimeout that rejects immediately when the job is cancelled. */
function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error(CANCELLED));
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(new Error(CANCELLED));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
// Emby's dashboard shows the session's app name/version from the Client and
// Version fields of X-Emby-Authorization, not the HTTP User-Agent. Derive them
// from the chosen UA so a custom preset (e.g. "CapyPlayer/1.0") is reflected in
// the Emby backend instead of a hardcoded client name.
function parseUaClient(ua) {
    const match = /^([^/]+)\/([^\s(]+)/.exec(ua.trim());
    if (match?.[1] && match?.[2]) {
        return { client: match[1].trim(), version: match[2] };
    }
    return parseUaClient(DEFAULT_UA);
}
function formatDeviceId(deviceName, deviceSuffix) {
    const base = `${deviceName.replace(/\s+/g, '-')}`;
    return deviceSuffix ? `${base}-${deviceSuffix}` : base;
}
function buildAuthHeader(deviceName, ua, token, deviceSuffix, configuredDeviceId) {
    // DeviceId must stay URL-safe: some stream proxies embed it in signed
    // redirect URLs and break on whitespace (the display name can keep spaces)
    const deviceId = validDeviceId(configuredDeviceId) ?? formatDeviceId(deviceName, deviceSuffix);
    const { client, version } = parseUaClient(ua);
    const parts = [
        `MediaBrowser Client="${client}"`,
        `Device="${deviceName}"`,
        `DeviceId="${deviceId}"`,
        `Version="${version}"`,
    ];
    if (token)
        parts.push(`Token="${token}"`);
    return parts.join(', ');
}
async function embyRequest(baseUrl, path, 
// `signal` aborts the request itself (e.g. a timeout); `cancelSignal` is the
// job's cancellation signal and additionally maps the abort to a Job cancelled
// error so the runner records the run as Cancelled rather than unreachable.
opts) {
    const url = `${baseUrl.replace(/\/$/, '')}${path}`;
    const method = opts.method ?? 'GET';
    const headers = {
        'Content-Type': 'application/json',
        'User-Agent': opts.ua,
    };
    if (opts.useTokenHeaderOnly) {
        if (opts.token)
            headers['X-Emby-Token'] = opts.token;
    }
    else {
        headers['X-Emby-Authorization'] = buildAuthHeader(opts.deviceName, opts.ua, opts.token, opts.deviceSuffix, opts.deviceId);
    }
    const body = opts.body != null ? JSON.stringify(opts.body) : undefined;
    throwIfAborted(opts.cancelSignal);
    let res;
    try {
        res = await (0, undici_1.fetch)(url, {
            method,
            headers,
            body,
            signal: opts.signal ?? opts.cancelSignal,
            dispatcher: dispatcherFor(opts.proxyUrl),
        });
    }
    catch (err) {
        throwIfAborted(opts.cancelSignal);
        // Network-level failure (ECONNREFUSED, ENOTFOUND, timeout, etc.)
        const cause = err?.cause?.message ?? err?.cause?.code ?? '';
        throw new Error(`连不上 Emby 服务器： ${url}${cause ? ` — ${cause}` : ''}`);
    }
    const text = await res.text();
    if (!res.ok) {
        // Try to extract a human-readable message from Emby's JSON error body
        let detail = text;
        try {
            const json = JSON.parse(text);
            if (typeof json.Message === 'string' && json.Message)
                detail = json.Message;
            else if (typeof json.message === 'string' && json.message)
                detail = json.message;
        }
        catch { /* leave detail as raw text */ }
        if (/maximum concurrent streams/i.test(detail)) {
            const err = new Error(`Emby 并发播放数已达上限（${res.status}），账号可能有会话未释放，本次延后重试：${detail}`);
            err.code = 'EMBY_CONCURRENT_LIMIT';
            throw err;
        }
        const actionLabel = path.startsWith('/Users/AuthenticateByName') ? 'Emby 登录失败'
            : path.startsWith('/Sessions/Playing') ? 'Emby 播放上报失败'
                : path.startsWith('/Sessions/Logout') ? 'Emby 登出失败'
                    : 'Emby 请求失败';
        throw new Error(`${actionLabel}（${res.status}）：${/access denied/i.test(detail) ? '访问被拒绝，账号无权限或被服务器拒绝' : detail}`);
    }
    return text ? JSON.parse(text) : null;
}
/** Resolves a configured proxy id to its URL from settings, if any. */
function resolveProxyUrl(proxyId) {
    if (!proxyId)
        return undefined;
    try {
        const raw = getSetting('proxies');
        if (!raw)
            return undefined;
        const list = JSON.parse(raw);
        return list.find(p => p.id === proxyId)?.url;
    }
    catch {
        return undefined;
    }
}
// Cap the connection test so the UI isn't stuck waiting on a dead host
const TEST_TIMEOUT_MS = 12000;
/**
 * Authenticate to Emby, falling back once to omitting X-Emby-Authorization when
 * a reverse-proxy gateway rejects that header with HTTP 403.
 */
async function authenticateEmby(serverUrl, opts) {
    const body = { Username: opts.username, Pw: opts.password };
    try {
        const auth = await embyRequest(serverUrl, '/Users/AuthenticateByName', {
            ...opts,
            method: 'POST',
            body,
        });
        return { auth, useTokenHeaderOnly: false };
    }
    catch (err) {
        if (err?.code === 'EMBY_CONCURRENT_LIMIT' || !/（403）/.test(String(err?.message ?? err)))
            throw err;
        console.warn(`[embywatch] ${serverUrl} rejected X-Emby-Authorization with 403 — retrying with X-Emby-Token mode`);
        const auth = await embyRequest(serverUrl, '/Users/AuthenticateByName', {
            ...opts,
            method: 'POST',
            useTokenHeaderOnly: true,
            body,
        });
        return { auth, useTokenHeaderOnly: true };
    }
}
/**
 * Authenticates against the Emby server without playing anything, so the UI
 * can confirm the server is reachable and the credentials are valid before a
 * job is saved.
 */
async function testEmbyConnectionOne(serverUrl, opts) {
    const ua = (typeof opts.userAgent === 'string' ? opts.userAgent.trim() : opts.userAgent) || (getSetting('default_ua') || '').trim() || DEFAULT_UA;
    const deviceName = resolveDeviceName((typeof opts.deviceName === 'string' ? opts.deviceName.trim() : opts.deviceName) || getSetting('default_device_name') || 'Mac', opts.username, serverUrl);
    const deviceId = resolveDeviceId(opts.deviceId, serverUrl, opts.username);
    const proxyUrl = resolveProxyUrl(opts.proxyId);
    let auth;
    let useTokenHeaderOnly = false;
    try {
        ({ auth, useTokenHeaderOnly } = await authenticateEmby(serverUrl, {
            ua,
            deviceName,
            deviceId,
            proxyUrl,
            signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
            username: opts.username,
            password: opts.password,
        }));
        return { ok: true, userName: auth?.User?.Name };
    }
    catch (err) {
        return { ok: false, error: err?.message ?? 'Connection failed' };
    }
    finally {
        if (auth?.AccessToken)
            await logoutEmby(serverUrl, { ua, deviceName, deviceId, proxyUrl, useTokenHeaderOnly, token: auth.AccessToken });
    }
}

/** 多线路连接测试：逐条尝试，任一成功即返回并标明用的哪条。 */
async function testEmbyConnection(serverUrl, opts) {
    const routes = normalizeServerUrls(serverUrl, opts);
    if (routes.length <= 1)
        return testEmbyConnectionOne(routes[0] ?? serverUrl, opts);
    const failures = [];
    for (let i = 0; i < routes.length; i++) {
        const r = await testEmbyConnectionOne(routes[i], opts);
        if (r.ok)
            return { ...r, serverUrl: routes[i], routeIndex: i + 1, routeCount: routes.length, routeFailures: failures };
        failures.push({ serverUrl: routes[i], error: r.error });
    }
    return { ok: false, error: `全部 ${routes.length} 条线路均连接失败：` + failures.map((f, i) => `${i + 1}) ${f.serverUrl} — ${f.error}`).join('；'), routeFailures: failures };
}
/**
 * Release the login session so zombie sessions don't pile up against the
 * server's concurrent-stream limit. Best-effort: a failed logout only logs,
 * it never changes the job result.
 */
async function logoutEmby(serverUrl, opts) {
    try {
        await embyRequest(serverUrl, '/Sessions/Logout', {
            ...opts,
            method: 'POST',
            signal: AbortSignal.timeout(10000),
        });
        console.log(`[embywatch] Logged out from ${serverUrl}`);
    }
    catch (err) {
        console.warn(`[embywatch] Logout failed for ${serverUrl} (ignored): ${err?.message ?? err}`);
    }
}
// Number of random items to try before giving up when verifying playability.
const MAX_PICK_ATTEMPTS = 5;
// Byte range fetched to confirm the media file is actually readable.
const PROBE_RANGE_BYTES = 65535;
/**
 * Fetch the first bytes of a stream URL, as a real player would.
 * A readable file yields 206 (partial) or 200 with body bytes.
 */
async function probeStream(url, opts) {
    try {
        const res = (await (0, undici_1.fetch)(url, {
            method: 'GET',
            headers: {
                'User-Agent': opts.ua,
                Range: `bytes=0-${PROBE_RANGE_BYTES}`,
            },
            signal: opts.signal,
            dispatcher: dispatcherFor(opts.proxyUrl),
        }));
        if (res.status !== 200 && res.status !== 206) {
            await res.body?.cancel?.();
            return false;
        }
        // Read one chunk and stop, rather than buffering the response. A 200 here means the
        // server ignored the Range header and is sending the whole file (common when a proxy
        // fronts Emby), so reading it in full would pull an entire movie into memory.
        const reader = res.body?.getReader?.();
        if (!reader)
            return false;
        try {
            const { done, value } = await reader.read();
            return !done && (value?.byteLength ?? 0) > 0;
        }
        finally {
            try {
                await reader.cancel?.();
            }
            catch { /* already closed */ }
        }
    }
    catch {
        // A cancelled job must abort, not be read as an unplayable item
        throwIfAborted(opts.signal);
        // Network-level failure reaching the stream, treat as unavailable
        return false;
    }
}
/**
 * Ask PlaybackInfo for the stream URL a real client would play. Some servers
 * front Emby with a proxy that only routes this form (e.g. redirecting
 * /videos/{id}/original.{container} to a dedicated stream host) and return
 * errors for the generic /Videos/{id}/stream path.
 */
async function getClientStreamUrl(baseUrl, itemId, mediaSourceId, opts) {
    try {
        const info = await embyRequest(baseUrl, `/Items/${itemId}/PlaybackInfo?UserId=${opts.userId}`, {
            method: 'POST',
            ua: opts.ua,
            token: opts.token,
            deviceName: opts.deviceName,
            deviceSuffix: opts.deviceSuffix,
            deviceId: opts.deviceId,
            proxyUrl: opts.proxyUrl,
            cancelSignal: opts.signal,
            useTokenHeaderOnly: opts.useTokenHeaderOnly,
            body: { DeviceProfile: { MaxStreamingBitrate: 140000000 } },
        });
        const sources = info?.MediaSources ?? [];
        const source = sources.find(s => s.Id === mediaSourceId) ?? sources[0];
        // directOnly keeps Real Watch on direct play; transcodeOnly is its last-resort
        // fallback for servers that advertise no direct stream at all
        const path = opts.directOnly
            ? source?.DirectStreamUrl
            : opts.transcodeOnly
                ? source?.TranscodingUrl
                : (source?.DirectStreamUrl ?? source?.TranscodingUrl ?? undefined);
        if (!path)
            return undefined;
        if (/^https?:\/\//i.test(path))
            return path;
        return `${baseUrl.replace(/\/$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
    }
    catch {
        throwIfAborted(opts.signal);
        // PlaybackInfo unsupported or failed, caller falls back to the static URL
        return undefined;
    }
}
/**
 * Confirm the media file is actually streamable, mimicking what a real player
 * does: fetch the first bytes of the stream. If the disk/mount is down, Emby
 * can't read the file and returns a non-2xx (or an empty body), so we treat the
 * item as unavailable and avoid reporting a fake watch.
 */
async function isMediaAvailable(baseUrl, itemId, mediaSourceId, opts) {
    // Prefer the URL a real client would play; proxies that offload streaming
    // to another host often only route this form
    const clientUrl = await getClientStreamUrl(baseUrl, itemId, mediaSourceId, opts);
    if (clientUrl && (await probeStream(clientUrl, opts)))
        return true;
    // Fall back to the generic static stream URL
    const params = new URLSearchParams({
        static: 'true',
        mediaSourceId: mediaSourceId || `mediasource_${itemId}`,
        api_key: opts.token,
    });
    const staticUrl = `${baseUrl.replace(/\/$/, '')}/Videos/${itemId}/stream?${params.toString()}`;
    return probeStream(staticUrl, opts);
}
function appendParam(url, key, value) {
    return `${url}${url.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`;
}
// Static direct-play stream URL, tied to the play session so the byte transfer
// registers against the reported Now Playing session on the Emby dashboard.
function buildStaticStreamUrl(baseUrl, itemId, mediaSourceId, opts) {
    const params = new URLSearchParams({
        static: 'true',
        mediaSourceId: mediaSourceId || `mediasource_${itemId}`,
        api_key: opts.token,
        PlaySessionId: opts.playSessionId,
        DeviceId: opts.deviceId,
    });
    return `${baseUrl.replace(/\/$/, '')}/Videos/${itemId}/stream?${params.toString()}`;
}
// Learn whether a stream URL is servable and, when it says so, its total size, so
// we can map a playback position to a byte offset. Servers behind proxies often
// answer without a length (chunked, redirected, or transcoding), which is fine:
// the caller streams open-ended instead of skipping Real Watch.
async function probeStreamSize(url, opts) {
    try {
        const res = (await (0, undici_1.fetch)(url, {
            method: 'GET',
            headers: { 'User-Agent': opts.ua, Range: 'bytes=0-0' },
            signal: opts.signal,
            dispatcher: dispatcherFor(opts.proxyUrl),
        }));
        const contentRange = res.headers.get('content-range');
        const contentLength = res.headers.get('content-length');
        await res.body?.cancel?.();
        const ok = res.status === 200 || res.status === 206;
        if (!ok)
            return { ok: false, size: 0 };
        if (contentRange) {
            const m = /\/(\d+)\s*$/.exec(contentRange);
            if (m)
                return { ok, size: Number(m[1]) };
        }
        if (res.status === 200 && contentLength)
            return { ok, size: Number(contentLength) };
        return { ok, size: 0 };
    }
    catch {
        throwIfAborted(opts.signal);
        return { ok: false, size: 0 };
    }
}
// An HLS playlist is a text manifest, not media bytes, so its length says nothing
// about the media and it has to be drained segment by segment.
function isHlsUrl(url) {
    return /\.m3u8(\?|$)/i.test(url);
}
function withPlaySession(url, playSessionId) {
    return /PlaySessionId=/.test(url) ? url : appendParam(url, 'PlaySessionId', playSessionId);
}
/**
 * Resolve the URL Real Watch streams from, in the order a real client would
 * settle on one: the static direct-play route, then the direct-stream URL
 * PlaybackInfo advertises (some proxies only route that form), and finally the
 * transcode stream for servers that offer no direct play at all. Transcoded bytes
 * are still real traffic, they just cost the server more.
 */
async function resolveRealStreamUrl(baseUrl, itemId, mediaSourceId, opts) {
    const staticUrl = buildStaticStreamUrl(baseUrl, itemId, mediaSourceId, opts);
    const staticProbe = await probeStreamSize(staticUrl, opts);
    if (staticProbe.ok)
        return { url: staticUrl, size: staticProbe.size, transcoding: false, hls: false };
    const direct = await getClientStreamUrl(baseUrl, itemId, mediaSourceId, { ...opts, directOnly: true });
    if (direct) {
        const url = withPlaySession(direct, opts.playSessionId);
        const probe = await probeStreamSize(url, opts);
        if (probe.ok)
            return { url, size: probe.size, transcoding: false, hls: isHlsUrl(url) };
    }
    // Direct play is unavailable or unservable: fall back to the transcode stream.
    const transcode = await getClientStreamUrl(baseUrl, itemId, mediaSourceId, { ...opts, transcodeOnly: true });
    if (!transcode)
        return undefined;
    const url = withPlaySession(transcode, opts.playSessionId);
    const probe = await probeStreamSize(url, opts);
    if (!probe.ok)
        return undefined;
    const hls = isHlsUrl(url);
    return { url, size: hls ? 0 : probe.size, transcoding: true, hls };
}
/**
 * Download bytes from a URL at real playback pace and discard them, so the
 * transfer looks like a player buffering without holding the chunk in memory.
 * `end` may be omitted for an open-ended range when the file size is unknown;
 * `maxBytes` then bounds how much of it is read before the body is released.
 */
async function drainRange(url, start, end, opts) {
    const res = (await (0, undici_1.fetch)(url, {
        method: 'GET',
        headers: { 'User-Agent': opts.ua, Range: `bytes=${start}-${end ?? ''}` },
        signal: opts.signal,
        dispatcher: dispatcherFor(opts.proxyUrl),
    }));
    if (res.status !== 200 && res.status !== 206) {
        await res.body?.cancel?.();
        throw new Error(`播放流返回状态码 ${res.status}`);
    }
    // Cap how much of the body is read: `end` gives the requested window, maxBytes bounds an
    // open-ended range, and an HLS segment (neither set) is read to EOF. A server that ignores
    // Range answers 200 with the whole file, so without a cap one interval would pull the
    // entire movie. Stopping only once the cap is passed lets a compliant 206 finish on `done`,
    // which leaves its socket reusable.
    const cap = Math.min(end != null ? end - start + 1 : Infinity, opts.maxBytes ?? Infinity);
    let bytes = 0;
    const reader = res.body?.getReader?.();
    if (reader) {
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                if (value)
                    bytes += value.byteLength;
                if (bytes > cap)
                    break;
            }
        }
        finally {
            try {
                await reader.cancel?.();
            }
            catch { /* already closed */ }
        }
    }
    return bytes;
}
// Fetch a text body (HLS playlists), returning undefined rather than throwing so
// a manifest hiccup only disables streaming for the segment.
async function fetchText(url, opts) {
    try {
        const res = (await (0, undici_1.fetch)(url, {
            method: 'GET',
            headers: { 'User-Agent': opts.ua },
            signal: opts.signal,
            dispatcher: dispatcherFor(opts.proxyUrl),
        }));
        if (!res.ok) {
            await res.body?.cancel?.();
            return undefined;
        }
        return await res.text();
    }
    catch {
        throwIfAborted(opts.signal);
        return undefined;
    }
}
/**
 * Resolve an HLS master/media playlist to its segment list. A master playlist
 * (variant streams only) is followed one level to its first variant.
 */
async function loadHlsSegments(playlistUrl, opts, depth = 0) {
    const body = await fetchText(playlistUrl, opts);
    if (!body)
        return [];
    const lines = body.split(/\r?\n/).map(l => l.trim());
    const abs = (uri) => new URL(uri, playlistUrl).toString();
    if (lines.some(l => l.startsWith('#EXT-X-STREAM-INF'))) {
        if (depth > 0)
            return [];
        const idx = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
        const variant = lines.slice(idx + 1).find(l => l && !l.startsWith('#'));
        return variant ? loadHlsSegments(abs(variant), opts, depth + 1) : [];
    }
    const segments = [];
    let duration = 0;
    for (const line of lines) {
        if (line.startsWith('#EXTINF:')) {
            duration = Number.parseFloat(line.slice('#EXTINF:'.length)) || 0;
        }
        else if (line && !line.startsWith('#')) {
            segments.push({ url: abs(line), duration });
            duration = 0;
        }
    }
    return segments;
}
function toSegment(candidate) {
    const itemId = candidate.Id;
    return {
        item: candidate,
        itemId,
        mediaSourceId: candidate.MediaSources?.[0]?.Id ?? itemId,
        runtimeSeconds: candidate.RunTimeTicks ? Math.floor(candidate.RunTimeTicks / TICKS_PER_SECOND) : 0,
    };
}
function reqOpts(ctx) {
    return { ua: ctx.ua, token: ctx.token, deviceName: ctx.deviceName, deviceSuffix: ctx.deviceSuffix, deviceId: ctx.deviceId, proxyUrl: ctx.proxyUrl, cancelSignal: ctx.signal, useTokenHeaderOnly: ctx.useTokenHeaderOnly };
}
function mediaOpts(ctx) {
    return { token: ctx.token, ua: ctx.ua, userId: ctx.userId, deviceName: ctx.deviceName, deviceSuffix: ctx.deviceSuffix, deviceId: ctx.deviceId, proxyUrl: ctx.proxyUrl, signal: ctx.signal, useTokenHeaderOnly: ctx.useTokenHeaderOnly };
}
/**
 * Build the Real Watch byte puller for a segment: resolve a stream URL, work out
 * a playback rate, and pick the strategy that suits what the server exposes
 * (ranged reads when the size is known, open-ended reads when it isn't, segment
 * reads for HLS). Returns undefined only when no URL is servable at all.
 */
async function buildStreamer(serverUrl, ctx, seg, playSessionId) {
    const { itemId, mediaSourceId, item, runtimeSeconds } = seg;
    const net = { ua: ctx.ua, proxyUrl: ctx.proxyUrl, signal: ctx.signal };
    const resolved = await resolveRealStreamUrl(serverUrl, itemId, mediaSourceId, {
        ...mediaOpts(ctx),
        playSessionId: playSessionId ?? ctx.playSessionId,
        deviceId: ctx.deviceId ?? formatDeviceId(ctx.deviceName, ctx.deviceSuffix),
    });
    if (!resolved)
        return undefined;
    const source = item.MediaSources?.[0];
    const fileSize = resolved.size > 0 ? resolved.size : Number(source?.Size) || 0;
    const bytesPerSecond = fileSize > 0 && runtimeSeconds > 0
        ? fileSize / runtimeSeconds
        : Number(source?.Bitrate) > 0
            ? Number(source.Bitrate) / 8
            : ASSUMED_BYTES_PER_SECOND;
    const kind = resolved.hls ? 'HLS transcode' : resolved.transcoding ? 'transcode' : 'direct';
    const rate = `~${Math.round((bytesPerSecond * 8) / 1000)} kbps`;
    console.log(`[embywatch] Real Watch — ${rate} ${kind} stream for "${item.Name}"${fileSize > 0 ? '' : ' (size unknown)'}`);
    if (resolved.hls) {
        const segments = await loadHlsSegments(resolved.url, net);
        if (!segments.length)
            return undefined;
        // Walk the playlist in step with playback, skipping past what the reported
        // position has already covered so a resume doesn't re-download the start.
        // Only when the playlist spans that position though: a transcode session
        // started mid-item lists segments from the current position, not from zero.
        const playlistSeconds = segments.reduce((s, e) => s + e.duration, 0);
        let cursor = 0;
        let covered = 0;
        return {
            transcoding: true,
            pull: async (from, to) => {
                while (playlistSeconds > from &&
                    cursor < segments.length &&
                    covered + segments[cursor].duration <= from) {
                    covered += segments[cursor].duration;
                    cursor++;
                }
                const window = Math.max(0, to - from);
                let bytes = 0;
                let pulled = 0;
                while (cursor < segments.length && pulled < window) {
                    const s = segments[cursor];
                    bytes += await drainRange(s.url, 0, undefined, net);
                    pulled += s.duration > 0 ? s.duration : window;
                    covered += s.duration;
                    cursor++;
                }
                return bytes;
            },
        };
    }
    const offsetAt = (sec) => {
        const at = Math.max(0, Math.floor(sec * bytesPerSecond));
        return fileSize > 0 ? Math.min(fileSize - 1, at) : at;
    };
    // With an unknown size the byte offset is only an estimate, so it can land past
    // the end of the file. The first 416 drops us back to reading from the start.
    let useOffsets = true;
    return {
        transcoding: resolved.transcoding,
        pull: async (from, to) => {
            const start = useOffsets ? offsetAt(from) : 0;
            if (fileSize > 0) {
                const end = Math.max(start, offsetAt(to) - 1);
                return drainRange(resolved.url, start, end, net);
            }
            // Size unknown: read open-ended and stop at this window's byte budget.
            const maxBytes = Math.max(1, Math.floor((to - from) * bytesPerSecond));
            try {
                return await drainRange(resolved.url, start, undefined, { ...net, maxBytes });
            }
            catch (e) {
                if (start === 0 || !/416/.test(String(e?.message)))
                    throw e;
                useOffsets = false;
                return drainRange(resolved.url, 0, undefined, { ...net, maxBytes });
            }
        },
    };
}
/** POST /Sessions/Playing → progress loop (+ Real Watch byte streaming) → /Sessions/Playing/Stopped. */
async function playSegment(serverUrl, ctx, seg, startSeconds, watchSeconds) {
    const { itemId, mediaSourceId } = seg;
    const startTicks = startSeconds * TICKS_PER_SECOND;
    // 先向服务器注册播放会话：部分分支（如 SNTP Lite 4.9.5）只认它自己签发的
    // PlaySessionId，客户端自造的 ID 会被拒（400 invalid_request / 409 playback_state_unavailable）。
    // 注册失败则沿用本地 PSID，对本来正常的服务器行为完全不变。
    let playSessionId = ctx.playSessionId;
    try {
        const info = await embyRequest(serverUrl, `/Items/${itemId}/PlaybackInfo?UserId=${ctx.userId}&PlaySessionId=${ctx.playSessionId}${mediaSourceId ? `&MediaSourceId=${mediaSourceId}` : ''}&StartTimeTicks=${startTicks}`, reqOpts(ctx));
        if (info && info.PlaySessionId)
            playSessionId = info.PlaySessionId;
    }
    catch { /* 注册失败：沿用本地 PSID */ }
    const playingBody = {
        ItemId: itemId,
        MediaSourceId: mediaSourceId,
        PlaySessionId: playSessionId,
        PositionTicks: startTicks,
        IsPaused: false,
        CanSeek: true,
        PlayMethod: 'DirectPlay',
    };
    try {
        await embyRequest(serverUrl, '/Sessions/Playing', { method: 'POST', ...reqOpts(ctx), body: playingBody });
    }
    catch (e) {
        // 兜底：仍被拒时重新注册一次，用服务端最新签发的 PSID 再试一次，其它错误原样抛出。
        const msg = String((e && e.message) || e);
        if (!/playback_state_unavailable|invalid_request|Sessions\/Playing \u2192 (400|409)/.test(msg))
            throw e;
        try {
            const info = await embyRequest(serverUrl, `/Items/${itemId}/PlaybackInfo?UserId=${ctx.userId}&PlaySessionId=${ctx.playSessionId}${mediaSourceId ? `&MediaSourceId=${mediaSourceId}` : ''}&StartTimeTicks=${startTicks}`, reqOpts(ctx));
            if (info && info.PlaySessionId)
                playSessionId = info.PlaySessionId;
        }
        catch { }
        await embyRequest(serverUrl, '/Sessions/Playing', { method: 'POST', ...reqOpts(ctx), body: { ...playingBody, PlaySessionId: playSessionId } });
    }
    // Real Watch: resolve a stream and pull the media bytes a real client would,
    // in step with the reported position. When nothing is servable we record why,
    // so the log explains itself instead of just reporting 0 bytes.
    let streamedBytes = 0;
    let streamer;
    let note;
    if (ctx.realWatch) {
        streamer = await buildStreamer(serverUrl, ctx, seg, playSessionId);
        if (!streamer) {
            note = 'no-stream-url';
            console.warn('[embywatch] Real Watch: the server serves no direct-play or transcode stream — streaming skipped for this segment');
        }
    }
    let elapsed = 0;
    let progressUnsupported = false;
    try {
        while (elapsed < watchSeconds) {
            const wait = nextProgressWaitS(watchSeconds - elapsed);
            if (streamer) {
                // Pull this interval's byte window while waiting, so real streaming
                // traffic tracks the reported position like an actual player.
                const from = startSeconds + elapsed;
                await Promise.all([
                    sleep(wait * 1000, ctx.signal),
                    streamer
                        .pull(from, from + wait)
                        .then(b => {
                        streamedBytes += b;
                    })
                        .catch(e => {
                        if (ctx.signal?.aborted)
                            return; // cancellation surfaces via sleep
                        console.warn('[embywatch] Real Watch stream chunk failed:', e?.message ?? e);
                    }),
                ]);
            }
            else {
                await sleep(wait * 1000, ctx.signal);
            }
            elapsed += wait;
            // Progress 是心跳；个别分支没有该接口(404)或会话租约失效(409)，只跳过并记一次日志，
            // 不能让整个保活流程失败。
            if (!progressUnsupported) {
                try {
                    await embyRequest(serverUrl, '/Sessions/Playing/Progress', {
                        method: 'POST',
                        ...reqOpts(ctx),
                        body: {
                            ItemId: itemId,
                            MediaSourceId: mediaSourceId,
                            PlaySessionId: playSessionId,
                            PositionTicks: Math.floor(startTicks + elapsed * TICKS_PER_SECOND),
                            IsPaused: false,
                            CanSeek: true,
                            PlayMethod: 'DirectPlay',
                        },
                    });
                }
                catch (err) {
                    const msg = String(err?.message ?? err);
                    // A revoked/expired token is not "server lacks the endpoint":
                    // keep going would report a watch the server never recorded.
                    if (/401|token_revoked|token revoked/i.test(msg)) {
                        throw new Error(`Emby 会话失效（401），本次播放无效：${msg.slice(0, 120)}`);
                    }
                    progressUnsupported = true;
                    console.warn(`[embywatch] Progress 心跳不被该服务器支持（${msg.slice(0, 120)}）— 已跳过，不影响保活结果`);
                }
            }
        }
    }
    catch (err) {
        // Cancelled (or failed) mid-playback: still tell Emby we stopped, otherwise
        // the session lingers in Now Playing until the server times it out.
        await reportStopped(serverUrl, ctx, seg, startSeconds + elapsed, playSessionId).catch(() => { });
        throw err;
    }
    await reportStopped(serverUrl, ctx, seg, startSeconds + watchSeconds, playSessionId);
    // A resolved stream that yielded nothing means every ranged read failed.
    if (ctx.realWatch && !note && streamedBytes === 0)
        note = 'stream-failed';
    return { streamedBytes, note, transcoded: streamer?.transcoding };
}
// The Stopped report deliberately ignores the job's cancel signal — it is the
// cleanup for a cancelled run, so it gets its own timeout instead.
const STOP_REPORT_TIMEOUT_MS = 10000;
async function reportStopped(serverUrl, ctx, seg, positionSeconds, playSessionId = ctx.playSessionId) {
    await embyRequest(serverUrl, '/Sessions/Playing/Stopped', {
        method: 'POST',
        ua: ctx.ua,
        token: ctx.token,
        deviceName: ctx.deviceName,
        deviceSuffix: ctx.deviceSuffix,
        deviceId: ctx.deviceId,
        proxyUrl: ctx.proxyUrl,
        useTokenHeaderOnly: ctx.useTokenHeaderOnly,
        signal: AbortSignal.timeout(STOP_REPORT_TIMEOUT_MS),
        body: {
            ItemId: seg.itemId,
            MediaSourceId: seg.mediaSourceId,
            PlaySessionId: playSessionId,
            PositionTicks: Math.floor(positionSeconds * TICKS_PER_SECOND),
            PlayMethod: 'DirectPlay',
        },
    });
}
async function markPlayed(serverUrl, ctx, itemId) {
    try {
        await embyRequest(serverUrl, `/Users/${ctx.userId}/PlayedItems/${itemId}`, { method: 'POST', ...reqOpts(ctx) });
        return true;
    }
    catch (e) {
        throwIfAborted(ctx.signal);
        console.warn('[embywatch] Failed to mark item as watched:', e);
        return false;
    }
}
/** First streamable segment from a candidate list, honouring verifyPlayable. */
async function firstPlayable(serverUrl, ctx, candidates, verifyPlayable) {
    for (const candidate of candidates) {
        throwIfAborted(ctx.signal);
        const seg = toSegment(candidate);
        if (!verifyPlayable || (await isMediaAvailable(serverUrl, seg.itemId, seg.mediaSourceId, mediaOpts(ctx)))) {
            return seg;
        }
        console.warn(`[embywatch] "${candidate.Name}" is not streamable — trying another item`);
    }
    return undefined;
}
/**
 * Resolve a configured library (name or 1-based index) to its Emby id. Returns
 * undefined when blank or unmatched, so callers fall back to the whole server.
 */
async function resolveLibraryId(serverUrl, ctx, library) {
    const raw = (library ?? '').trim();
    if (!raw)
        return undefined;
    try {
        const views = await embyRequest(serverUrl, `/Users/${ctx.userId}/Views`, reqOpts(ctx));
        const items = views.Items ?? [];
        // Name match first, so a library literally named "4" wins over index 4.
        const byName = items.find(v => (v.Name ?? '').trim().toLowerCase() === raw.toLowerCase());
        if (byName)
            return byName.Id;
        if (/^\d+$/.test(raw)) {
            const idx = Number(raw) - 1; // 1-based
            if (idx >= 0 && idx < items.length)
                return items[idx].Id;
        }
        console.warn(`[embywatch] Library "${raw}" 不存在 — using the whole server`);
        return undefined;
    }
    catch (e) {
        throwIfAborted(ctx.signal);
        console.warn('[embywatch] Failed to list libraries, using the whole server:', e);
        return undefined;
    }
}
// Library scoping notes: some servers (and ID-aliasing proxies) ignore ParentId
// on Resume/NextUp and on any item-selector query (Ids, SearchTerm, Filters), and
// won't recurse to Episodes under a library. Only plain ParentId *browsing* of a
// library's Series/Movies is reliable. So we never enumerate the whole library
// (that reads like scraping) — we take a small random sample to pick from, and
// scoped resume returns only in-library resumables (or nothing), never the global
// Continue Watching list.
const LIBRARY_SAMPLE_SIZE = 12;
async function available(serverUrl, ctx, seg) {
    return isMediaAvailable(serverUrl, seg.itemId, seg.mediaSourceId, mediaOpts(ctx));
}
/** A bounded random sample of a library's Series/Movies (no full enumeration). */
async function librarySample(serverUrl, ctx, parentId, limit) {
    try {
        const page = await embyRequest(serverUrl, `/Users/${ctx.userId}/Items?ParentId=${parentId}&Recursive=true&IncludeItemTypes=Series,Movie&SortBy=Random&Limit=${limit}&Fields=RunTimeTicks,MediaSources`, reqOpts(ctx));
        return page.Items ?? [];
    }
    catch {
        throwIfAborted(ctx.signal);
        return [];
    }
}
/** Expand a library member to a segment: a Series → a random episode; a Movie as-is. */
async function memberToSegment(serverUrl, ctx, member) {
    if (member.Type !== 'Series')
        return toSegment(member);
    const eps = await embyRequest(serverUrl, `/Shows/${member.Id}/Episodes?UserId=${ctx.userId}&Fields=RunTimeTicks,MediaSources`, reqOpts(ctx));
    const list = eps.Items ?? [];
    if (!list.length)
        return undefined;
    return toSegment(list[Math.floor(Math.random() * list.length)]);
}
// Pick a random streamable segment from within a library, using a bounded sample.
async function pickRandomFromLibrary(serverUrl, ctx, parentId, verifyPlayable) {
    const sample = await librarySample(serverUrl, ctx, parentId, LIBRARY_SAMPLE_SIZE);
    const maxAttempts = Math.min(sample.length, verifyPlayable ? MAX_PICK_ATTEMPTS : 1);
    const tried = new Set();
    for (let attempt = 0; attempt < maxAttempts && tried.size < sample.length; attempt++) {
        throwIfAborted(ctx.signal);
        let idx = Math.floor(Math.random() * sample.length);
        while (tried.has(idx))
            idx = (idx + 1) % sample.length;
        tried.add(idx);
        const seg = await memberToSegment(serverUrl, ctx, sample[idx]);
        if (!seg)
            continue;
        if (!verifyPlayable || (await available(serverUrl, ctx, seg)))
            return seg;
        console.warn(`[embywatch] "${seg.item.Name}" is not streamable — trying another library item`);
    }
    return undefined;
}
// Library membership for a resume candidate. The primary signal is the item's
// Ancestors chain: real Emby servers return it with the library's CollectionFolder
// (view) id, even though the physical ParentId chain runs through separate folders
// (Series -> letter folder -> disk folder -> root), so "series ParentId == view id"
// never matches there. Falls back to the series' ParentId for aliasing proxies that
// flatten the hierarchy and 404 on Ancestors. Bounded: at most one lookup per series
// (episodes of a series share the same ancestors), cached across the resume list.
async function ancestorsIncludeLibrary(serverUrl, ctx, itemId, libraryId) {
    try {
        const anc = await embyRequest(serverUrl, `/Items/${itemId}/Ancestors?UserId=${ctx.userId}`, reqOpts(ctx));
        return Array.isArray(anc) && anc.some((a) => a?.Id === libraryId);
    }
    catch {
        throwIfAborted(ctx.signal);
        return false;
    }
}
async function seriesParentId(serverUrl, ctx, seriesId) {
    try {
        const s = await embyRequest(serverUrl, `/Users/${ctx.userId}/Items/${seriesId}?Fields=ParentId`, reqOpts(ctx));
        return s?.ParentId;
    }
    catch {
        throwIfAborted(ctx.signal);
        return undefined;
    }
}
async function itemInLibrary(serverUrl, ctx, item, libraryId, cache) {
    if (!item)
        return false;
    if (item.ParentId === libraryId)
        return true; // movie/series directly under the view
    const key = item.Type === 'Episode' ? (item.SeriesId ?? item.Id) : item.Id;
    if (cache.has(key))
        return cache.get(key);
    let inLib = await ancestorsIncludeLibrary(serverUrl, ctx, item.Id, libraryId);
    if (!inLib) {
        const seriesId = item.Type === 'Episode' ? item.SeriesId : item.Id;
        if (seriesId)
            inLib = (await seriesParentId(serverUrl, ctx, seriesId)) === libraryId;
    }
    cache.set(key, inLib);
    return inLib;
}
// In-library resume: the global Continue Watching list (which the proxy returns
// unscoped) filtered to the target library by each item's series ParentId. This
// is what lets us resume the right in-library show without scanning the library.
async function libraryResumeSegment(serverUrl, ctx, parentId, verifyPlayable) {
    let res;
    try {
        res = await embyRequest(serverUrl, `/Users/${ctx.userId}/Items/Resume?Limit=25&MediaTypes=Video&Recursive=true&Fields=RunTimeTicks,MediaSources,UserData,ParentId,SeriesId`, reqOpts(ctx));
    }
    catch {
        throwIfAborted(ctx.signal);
        return undefined;
    }
    const cache = new Map();
    for (const cand of res.Items ?? []) {
        throwIfAborted(ctx.signal);
        if (Number(cand.UserData?.PlaybackPositionTicks) <= 0)
            continue;
        if (!(await itemInLibrary(serverUrl, ctx, cand, parentId, cache)))
            continue;
        const seg = toSegment(cand);
        if (!verifyPlayable || (await available(serverUrl, ctx, seg)))
            return seg;
    }
    return undefined;
}
/** Random streamable item (existing behaviour), retried up to MAX_PICK_ATTEMPTS. */
async function pickRandomSegment(serverUrl, ctx, verifyPlayable, parentId) {
    const attempts = verifyPlayable ? MAX_PICK_ATTEMPTS : 1;
    const scope = parentId ? `&ParentId=${parentId}` : '';
    for (let attempt = 1; attempt <= attempts; attempt++) {
        const items = await embyRequest(serverUrl, `/Users/${ctx.userId}/Items?SortBy=Random&Limit=1&IncludeItemTypes=Episode,Movie&Recursive=true&Fields=RunTimeTicks,MediaSources${scope}`, reqOpts(ctx));
        if (!items.Items?.length)
            return undefined;
        const seg = toSegment(items.Items[0]);
        if (!verifyPlayable || (await isMediaAvailable(serverUrl, seg.itemId, seg.mediaSourceId, mediaOpts(ctx)))) {
            return seg;
        }
        console.warn(`[embywatch] "${seg.item.Name}" is not streamable 后重试（第 ${attempt}/${attempts}) — trying another item`);
    }
    return undefined;
}
/** The next episode in the series after `item`, or undefined at the series end. */
async function getNextEpisode(serverUrl, ctx, item, verifyPlayable) {
    if (item.Type !== 'Episode' || !item.SeriesId)
        return undefined;
    const eps = await embyRequest(serverUrl, `/Shows/${item.SeriesId}/Episodes?UserId=${ctx.userId}&Fields=RunTimeTicks,MediaSources`, reqOpts(ctx));
    const list = eps.Items ?? [];
    const idx = list.findIndex(e => e.Id === item.Id);
    if (idx < 0 || idx + 1 >= list.length)
        return undefined;
    const next = toSegment(list[idx + 1]);
    if (verifyPlayable && !(await isMediaAvailable(serverUrl, next.itemId, next.mediaSourceId, mediaOpts(ctx)))) {
        return undefined;
    }
    return next;
}
// Bound the chain so a bad runtime/position can never loop forever.
const MAX_SEQUENCE_SEGMENTS = 30;
/**
 * Sequence Play: resume where the user left off (Emby "Continue Watching"),
 * else the next unwatched episode (Next Up), else a random item; then keep
 * playing the next episode each time one finishes until the play duration is
 * used up. An episode is marked watched only when it actually reaches the end,
 * so a partially-watched item stays in the resume list for next time.
 */
async function runSequencePlay(serverUrl, ctx, config, opts) {
    const { playDuration, verifyPlayable, parentId } = opts;
    const asResume = (seg) => {
        const posTicks = Number(seg.item.UserData?.PlaybackPositionTicks) || 0;
        const start = posTicks > 0 ? Math.floor(posTicks / TICKS_PER_SECOND) : 0;
        console.log(`[embywatch] Sequence Play: resuming "${seg.item.Name}" at ${start}s`);
        return { seg, start };
    };
    const asRandom = (seg, label) => {
        const start = randomStartS(seg.runtimeSeconds);
        console.log(`[embywatch] Sequence Play: ${label} "${seg.item.Name}" from ${start}s`);
        return { seg, start };
    };
    // Pick within the library (bounded, no full scan). Resume is scoped and only
    // kept when it has a real playback position; otherwise start a random title.
    const pickInLibrary = async (lib) => {
        const resumeSeg = await libraryResumeSegment(serverUrl, ctx, lib, verifyPlayable);
        if (resumeSeg)
            return asResume(resumeSeg);
        const seg = await pickRandomFromLibrary(serverUrl, ctx, lib, verifyPlayable);
        return seg ? asRandom(seg, 'nothing to resume, random from library') : undefined;
    };
    // Whole-server selection (no library scope): resume → next up → random.
    const pickWholeServer = async () => {
        const resume = await embyRequest(serverUrl, `/Users/${ctx.userId}/Items/Resume?Limit=10&MediaTypes=Video&Recursive=true&Fields=RunTimeTicks,MediaSources`, reqOpts(ctx));
        let seg = await firstPlayable(serverUrl, ctx, resume.Items ?? [], verifyPlayable);
        if (seg)
            return asResume(seg);
        const nextUp = await embyRequest(serverUrl, `/Shows/NextUp?UserId=${ctx.userId}&Limit=10&Fields=RunTimeTicks,MediaSources`, reqOpts(ctx));
        seg = await firstPlayable(serverUrl, ctx, nextUp.Items ?? [], verifyPlayable);
        if (seg) {
            console.log(`[embywatch] Sequence Play: starting Next Up "${seg.item.Name}"`);
            return { seg, start: 0 };
        }
        seg = await pickRandomSegment(serverUrl, ctx, verifyPlayable);
        return seg ? asRandom(seg, 'nothing to resume, random') : undefined;
    };
    let started = parentId ? await pickInLibrary(parentId) : await pickWholeServer();
    // If the chosen library has nothing to play, fall back to the whole server.
    if (!started && parentId) {
        console.warn('[embywatch] Sequence Play: library has nothing to play — falling back to the whole server');
        started = await pickWholeServer();
    }
    if (!started) {
        throw new Error('Emby 服务器上没有可播放内容，媒体可能离线（硬盘未挂载），本次跳过上报');
    }
    let cur = started.seg;
    let curStart = started.start;
    let budget = jitteredDurationS(playDuration);
    let totalStreamed = 0;
    let episodesCompleted = 0;
    const episodes = [];
    for (let i = 0; i < MAX_SEQUENCE_SEGMENTS && cur && budget > 0; i++) {
        throwIfAborted(ctx.signal);
        const rt = cur.runtimeSeconds;
        const episodeRemaining = rt > 0 ? Math.max(0, rt - curStart) : budget;
        const watchSeconds = Math.min(budget, episodeRemaining);
        let segStreamed = 0;
        let segNote;
        let segTranscoded = false;
        if (watchSeconds > 0) {
            console.log(`[embywatch] Watching "${cur.item.Name}" (${cur.item.Type}) from ${curStart}s for ${watchSeconds}s`);
            const played = await playSegment(serverUrl, ctx, cur, curStart, watchSeconds);
            segStreamed = played.streamedBytes;
            segNote = played.note;
            segTranscoded = played.transcoded === true;
            totalStreamed += segStreamed;
        }
        const end = curStart + watchSeconds;
        const finished = rt > 0 && end >= Math.floor(rt * 0.99);
        budget -= watchSeconds;
        // Mark watched only when the episode actually reached its end.
        let marked = false;
        if (finished && config.markWatched === true)
            marked = await markPlayed(serverUrl, ctx, cur.itemId);
        if (finished)
            episodesCompleted++;
        // Record every segment that actually played (skip zero-length resume-at-end hops).
        if (watchSeconds > 0) {
            episodes.push({
                itemType: cur.item.Type ?? 'Unknown',
                title: cur.item.Name ?? 'Unknown',
                seriesName: cur.item.SeriesName,
                seasonNumber: cur.item.ParentIndexNumber,
                episodeNumber: cur.item.IndexNumber,
                runtimeSeconds: rt,
                startSeconds: curStart,
                endSeconds: end,
                watchedSeconds: watchSeconds,
                markedWatched: marked,
                streamedBytes: ctx.realWatch ? segStreamed : undefined,
                realWatchNote: segNote,
                realWatchTranscoded: segTranscoded ? true : undefined,
            });
        }
        if (!finished)
            break; // budget exhausted mid-item; leave the partial in resume
        cur = await getNextEpisode(serverUrl, ctx, cur.item, verifyPlayable);
        curStart = 0;
    }
    // Fall back to a placeholder entry if nothing ever played (e.g. runtime unknown
    // and budget 0), so the log always has a top-level item.
    const totalWatched = episodes.reduce((s, e) => s + e.watchedSeconds, 0);
    const head = episodes[episodes.length - 1] ?? {
        itemType: 'Unknown',
        title: 'Unknown',
        runtimeSeconds: 0,
        startSeconds: 0,
        endSeconds: 0,
        watchedSeconds: 0,
        markedWatched: false,
    };
    // Surface the first segment's failure reason at the top level, so a run that
    // streamed nothing says why rather than showing a bare 0 MB.
    const runNote = episodes.find(e => e.realWatchNote)?.realWatchNote;
    const runTranscoded = episodes.some(e => e.realWatchTranscoded);
    if (ctx.realWatch) {
        console.log(`[embywatch] Real Watch streamed ${(totalStreamed / 1048576).toFixed(1)} MB across ${episodes.length} segment(s)`);
    }
    console.log(`[embywatch] Sequence Play complete — ${episodes.length} segment(s), ${episodesCompleted} finished, ${totalWatched}s total`);
    return {
        ...head,
        // watchedSeconds reflects the whole sequence so the total matches playDuration
        watchedSeconds: totalWatched,
        streamedBytes: ctx.realWatch ? totalStreamed : undefined,
        realWatchNote: totalStreamed === 0 ? runNote : undefined,
        realWatchTranscoded: runTranscoded ? true : undefined,
        sequencePlay: true,
        episodesCompleted,
        episodes,
    };
}
async function runSingleEmbywatch(serverUrl, config, signal, deviceSuffix) {
    throwIfAborted(signal);
    const ua = (typeof config.userAgent === 'string' ? config.userAgent.trim() : config.userAgent) || (getSetting('default_ua') || '').trim() || DEFAULT_UA;
    const playDuration = config.playDuration ?? Number(getSetting('default_play_duration') ?? 300);
    const deviceTemplate = (typeof config.deviceName === 'string' ? config.deviceName.trim() : config.deviceName) || getSetting('default_device_name') || 'Yamby';
    const deviceName = resolveDeviceName(deviceTemplate, config.username, serverUrl);
    const resolvedSuffix = deviceSuffix || undefined;
    const deviceId = resolveDeviceId(config.deviceId, serverUrl, config.username, resolvedSuffix);
    const proxyUrl = resolveProxyUrl(config.proxyId);
    // 1. Authenticate
    const { auth, useTokenHeaderOnly } = await authenticateEmby(serverUrl, {
        ua,
        deviceName,
        deviceSuffix: resolvedSuffix,
        deviceId,
        proxyUrl,
        cancelSignal: signal,
        username: config.username,
        password: config.password,
    });
    const token = auth.AccessToken;
    const userId = auth.User.Id;
    try {
        return await runAuthenticatedEmbywatch(serverUrl, config, signal, { auth, useTokenHeaderOnly, ua, playDuration, deviceName, resolvedSuffix, deviceId, proxyUrl, token, userId });
    }
    finally {
        await logoutEmby(serverUrl, { ua, deviceName, deviceSuffix: resolvedSuffix, deviceId, proxyUrl, useTokenHeaderOnly, token });
    }
}
async function runAuthenticatedEmbywatch(serverUrl, config, signal, session) {
    const { auth, useTokenHeaderOnly, ua, playDuration, deviceName, resolvedSuffix, deviceId, proxyUrl, token, userId } = session;
    console.log(`[embywatch] Authenticated as "${auth.User.Name}" on ${serverUrl}${useTokenHeaderOnly ? ' (X-Emby-Token mode)' : ''}`);
    // 2. Build the play context (session id, device, streaming flag).
    const verifyPlayable = config.verifyPlayable !== false;
    const ctx = {
        token,
        ua,
        userId,
        deviceName,
        deviceSuffix: resolvedSuffix,
        deviceId,
        proxyUrl,
        useTokenHeaderOnly,
        playSessionId: (0, node_crypto_1.randomUUID)(),
        realWatch: config.realWatch === true,
        signal,
    };
    // Optionally scope everything to one library (name or 1-based index).
    const parentId = await resolveLibraryId(serverUrl, ctx, config.library);
    if (parentId)
        console.log(`[embywatch] Scoped to library "${config.library}"`);
    // Sequence Play resumes and chains episodes; the default path plays one random item.
    if (config.sequencePlay === true) {
        return runSequencePlay(serverUrl, ctx, config, { playDuration, verifyPlayable, parentId });
    }
    // 3. Pick a random streamable item. When the disk is down the metadata item
    // still exists, so verifying playability avoids reporting an unplayable file.
    let picked = parentId
        ? await pickRandomFromLibrary(serverUrl, ctx, parentId, verifyPlayable)
        : await pickRandomSegment(serverUrl, ctx, verifyPlayable);
    // If the chosen library has nothing to play, fall back to the whole server.
    if (!picked && parentId) {
        console.warn('[embywatch] Library has nothing to play — falling back to the whole server');
        picked = await pickRandomSegment(serverUrl, ctx, verifyPlayable);
    }
    if (!picked) {
        throw new Error('Emby 服务器上没有可播放内容，媒体可能离线（硬盘未挂载），本次跳过上报');
    }
    const { item, itemId, runtimeSeconds } = picked;
    // 4. Start at a random point within the first 20% of the item
    const startSeconds = randomStartS(runtimeSeconds);
    // 5. Watch playDuration ±30%, capped so we don't overshoot the end
    const actualDuration = jitteredDurationS(playDuration);
    // Allow completing the item when markWatched is enabled; otherwise cap at 97%.
    const maxWatchable = runtimeSeconds > 0
        ? Math.max(0, (config.markWatched === true ? runtimeSeconds : Math.floor(runtimeSeconds * 0.97)) - startSeconds)
        : Infinity;
    const watchDuration = maxWatchable < Infinity ? Math.min(actualDuration, maxWatchable) : actualDuration;
    const endSeconds = startSeconds + watchDuration;
    console.log(`[embywatch] Watching "${item.Name}" (${item.Type}) from ${startSeconds}s, duration ${watchDuration}s`);
    const { streamedBytes, note, transcoded } = await playSegment(serverUrl, ctx, picked, startSeconds, watchDuration);
    // 6. Optionally mark the item as watched (off unless explicitly enabled:
    // marking a barely-watched item as played is a strong script tell)
    let markedWatched = false;
    // Only a finished item may be marked played (same rule as the sequence branch:
    // marking something watched after a few seconds is a strong script tell).
    const singleFinished = runtimeSeconds > 0 && endSeconds >= Math.floor(runtimeSeconds * 0.99);
    if (config.markWatched === true && singleFinished)
        markedWatched = await markPlayed(serverUrl, ctx, itemId);
    if (ctx.realWatch) {
        console.log(`[embywatch] Real Watch streamed ${(streamedBytes / 1048576).toFixed(1)} MB for "${item.Name}"`);
    }
    console.log(`[embywatch] Session complete for "${item.Name}" — marked watched: ${markedWatched}`);
    return {
        itemType: item.Type ?? 'Unknown',
        title: item.Name ?? 'Unknown',
        seriesName: item.SeriesName,
        seasonNumber: item.ParentIndexNumber,
        episodeNumber: item.IndexNumber,
        runtimeSeconds,
        startSeconds,
        endSeconds,
        watchedSeconds: watchDuration,
        markedWatched,
        streamedBytes: ctx.realWatch ? streamedBytes : undefined,
        realWatchNote: note,
        realWatchTranscoded: transcoded ? true : undefined,
    };
}

/**
 * 单账号多线路：按顺序逐条尝试，某条失败自动切下一条；
 * 全部失败才抛错，并把每条的失败原因汇总。并发上限是账号级问题，
 * 换线路无济于事且可能加重，直接抛出不切换。
 */
async function runSingleWithRouteFallback(routes, config, signal, deviceSuffix) {
    const failures = [];
    for (let i = 0; i < routes.length; i++) {
        throwIfAborted(signal);
        try {
            const res = await runSingleEmbywatch(routes[i], config, signal, deviceSuffix);
            if (failures.length > 0)
                console.log(`[embywatch] 线路 ${i + 1}/${routes.length} (${routes[i]}) 成功，前 ${failures.length} 条失败已自动切换`);
            return { ...res, serverUrl: routes[i], routeIndex: i + 1, routeCount: routes.length, ...(failures.length ? { routeFailures: failures } : {}) };
        }
        catch (err) {
            throwIfAborted(signal);
            if (err?.code === 'EMBY_CONCURRENT_LIMIT')
                throw err;
            const msg = err instanceof Error ? err.message : String(err);
            failures.push({ serverUrl: routes[i], error: msg });
            if (i + 1 < routes.length)
                console.warn(`[embywatch] 线路 ${i + 1}/${routes.length} (${routes[i]}) 失败：${msg} — 自动尝试下一条线路`);
        }
    }
    const err = new Error(routes.length > 1
        ? `全部 ${routes.length} 条线路均失败：` + failures.map((f, i) => `${i + 1}) ${f.serverUrl} — ${f.error}`).join('；')
        : failures[0].error);
    err.routeFailures = failures;
    throw err;
}
async function runEmbywatch(serverUrl, config, signal, runState) {
    throwIfAborted(signal);
    const accounts = normalizeEmbyAccounts(config);
    if (accounts.length === 0) {
        throw new Error('请填写 Emby 用户名和密码');
    }
    const routes = normalizeServerUrls(serverUrl, config);
    if (routes.length === 0) {
        throw new Error('请填写 Emby 服务器地址（http:// 或 https:// 开头）');
    }
    if (accounts.length === 1) {
        return runSingleWithRouteFallback(routes, { ...config, username: accounts[0].username, password: accounts[0].password }, signal);
    }
    const completedMap = runState?.completedAccounts instanceof Map ? runState.completedAccounts : null;
    const accountResults = [];
    for (let i = 0; i < accounts.length; i++) {
        throwIfAborted(signal);
        const acc = accounts[i];
        const cached = completedMap?.get(acc.username);
        if (cached) {
            accountResults.push(cached);
            continue;
        }
        if (i > 0) {
            const staggerMs = (config.playDuration ?? 120) <= 10 ? 0 : 2000 + Math.floor(Math.random() * 3000);
            if (staggerMs > 0)
                await sleep(staggerMs, signal);
        }
        try {
            const res = await runSingleWithRouteFallback(routes, { ...config, username: acc.username, password: acc.password }, signal, i > 0 ? String(i + 1) : undefined);
            const entry = { username: acc.username, ok: true, ...res };
            completedMap?.set(acc.username, entry);
            accountResults.push(entry);
        }
        catch (err) {
            throwIfAborted(signal);
            const msg = err instanceof Error ? err.message : String(err);
            accountResults.push({ username: acc.username, ok: false, error: msg });
        }
    }
    const okList = accountResults.filter(r => r.ok);
    const failList = accountResults.filter(r => !r.ok);
    const summary = {
        accountCount: accounts.length,
        successCount: okList.length,
        failedCount: failList.length,
        accounts: accountResults,
        itemType: okList[0]?.itemType ?? 'Unknown',
        title: accountResults.map(r => (r.ok ? `${r.username}: ${r.title}` : `${r.username}: 失败(${r.error})`)).join(' | '),
        watchedSeconds: okList.reduce((sum, r) => sum + (r.watchedSeconds || 0), 0),
        markedWatched: okList.length > 0 && okList.every(r => r.markedWatched),
        realWatchNote: okList.find(r => r.realWatchNote)?.realWatchNote,
    };
    if (failList.length > 0) {
        const errText = failList.map(r => `${r.username}: ${r.error}`).join('; ');
        throw new EmbywatchError(`${failList.length}/${accounts.length} 个 Emby 账号保活失败 — ${errText}`, summary);
    }
    return summary;
}
