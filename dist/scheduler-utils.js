"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toMinutes = toMinutes;
exports.pickNextRun = pickNextRun;
exports.isValidWindow = isValidWindow;
exports.parseConfigObject = parseConfigObject;
exports.sanitizeJobConfig = sanitizeJobConfig;
exports.maskConfigSecrets = maskConfigSecrets;
exports.unmaskConfigSecrets = unmaskConfigSecrets;
exports.CONFIG_SECRET_MASK = "********";
const luxon_1 = require("luxon");
function isValidWindow(start, end) {
    return (Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 0 &&
        start < 2400 &&
        end > 0 &&
        end <= 2400 &&
        start < end &&
        start % 100 < 60 &&
        (end === 2400 || end % 100 < 60));
}
function parseConfigObject(raw) {
    if (!raw)
        return {};
    let cur = raw;
    for (let i = 0; i < 4 && typeof cur === "string"; i++) {
        const trimmed = cur.trim();
        if (!trimmed)
            return {};
        try {
            cur = JSON.parse(trimmed);
        }
        catch {
            return {};
        }
    }
    return cur && typeof cur === "object" && !Array.isArray(cur) ? cur : {};
}
function sanitizeJobConfig(config) {
    const base = typeof config === "string" ? parseConfigObject(config) : config;
    if (!base || typeof base !== "object" || Array.isArray(base))
        return {};
    const c = { ...base };
    if (typeof c.userAgent === "string") {
        c.userAgent = c.userAgent.trim();
        if (!c.userAgent)
            delete c.userAgent;
    }
    else if (c.userAgent != null && typeof c.userAgent !== "string") {
        delete c.userAgent;
    }
    if (typeof c.deviceName === "string") {
        c.deviceName = c.deviceName.trim();
        if (!c.deviceName)
            delete c.deviceName;
    }
    else if (c.deviceName != null && typeof c.deviceName !== "string") {
        delete c.deviceName;
    }
    // 观影保活多线路：只保留合法 http(s) 地址，去重去尾斜杠；空则删字段（单线路旧配置不变）
    if (c.serverUrls != null) {
        const seen = new Set();
        const urls = [];
        for (const v of Array.isArray(c.serverUrls) ? c.serverUrls : []) {
            const raw = typeof v === "string" ? v : (v && typeof v === "object" ? v.url : "");
            const u = String(raw ?? "").trim().replace(/\/+$/, "");
            if (!/^https?:\/\//i.test(u) || seen.has(u.toLowerCase()))
                continue;
            seen.add(u.toLowerCase());
            urls.push(u);
        }
        if (urls.length)
            c.serverUrls = urls;
        else
            delete c.serverUrls;
    }
    return c;
}
function maskConfigSecrets(raw) {
    if (raw == null || raw === "")
        return raw ?? null;
    const cfg = parseConfigObject(raw);
    if (!Object.keys(cfg).length)
        return typeof raw === "string" ? raw : JSON.stringify(cfg);
    const out = { ...cfg };
    if (typeof out.password === "string" && out.password)
        out.password = exports.CONFIG_SECRET_MASK;
    if (Array.isArray(out.accounts)) {
        out.accounts = out.accounts.map((a) => {
            if (!a || typeof a !== "object")
                return a;
            if (typeof a.password === "string" && a.password)
                return { ...a, password: exports.CONFIG_SECRET_MASK };
            return a;
        });
    }
    return JSON.stringify(out);
}
function unmaskConfigSecrets(incoming, storedRaw) {
    if (incoming == null)
        return null;
    const cfg = sanitizeJobConfig(incoming);
    const stored = parseConfigObject(storedRaw);
    const storedAccounts = Array.isArray(stored.accounts) ? stored.accounts : [];
    const byUser = new Map();
    for (const sa of storedAccounts) {
        if (sa && typeof sa.username === "string" && sa.username.trim() && typeof sa.password === "string" && sa.password) {
            byUser.set(sa.username.trim().toLowerCase(), sa.password);
        }
    }
    if (typeof stored.username === "string" && stored.username.trim() && typeof stored.password === "string" && stored.password) {
        if (!byUser.has(stored.username.trim().toLowerCase())) {
            byUser.set(stored.username.trim().toLowerCase(), stored.password);
        }
    }
    if (cfg.password === exports.CONFIG_SECRET_MASK) {
        const u = typeof cfg.username === "string" ? cfg.username.trim().toLowerCase() : "";
        const restored = (u && byUser.get(u)) || (typeof stored.password === "string" ? stored.password : "");
        if (restored)
            cfg.password = restored;
        else
            delete cfg.password;
    }
    if (Array.isArray(cfg.accounts)) {
        cfg.accounts = cfg.accounts.map((a, idx) => {
            if (!a || typeof a !== "object")
                return a;
            if (a.password !== exports.CONFIG_SECRET_MASK)
                return a;
            const u = typeof a.username === "string" ? a.username.trim().toLowerCase() : "";
            const byIdx = storedAccounts[idx];
            const restored = (u && byUser.get(u)) || (byIdx && typeof byIdx.password === "string" ? byIdx.password : "");
            if (restored)
                return { ...a, password: restored };
            const copy = { ...a };
            delete copy.password;
            return copy;
        });
    }
    return cfg;
}
function toMinutes(hhmm) {
    return Math.floor(hhmm / 100) * 60 + (hhmm % 100);
}
const MAX_RANDOM_ATTEMPTS = 20;
function atMinute(day, minuteOfDay) {
    // Random second/ms: firing every job at :00.000 is a machine pattern
    // (TG-Persona / TGAutoSign randomise within the window).
    return day.set({
        hour: Math.floor(minuteOfDay / 60),
        minute: minuteOfDay % 60,
        second: Math.floor(Math.random() * 60),
        millisecond: Math.floor(Math.random() * 1000),
    });
}
/**
 * Picks a random minute in [startMin, endMin) on the given day, staying at
 * least gapMinutes away from every occupied slot. When the window is too
 * crowded to honour the gap, falls back to the minute furthest from its
 * nearest neighbour so behaviour degrades gracefully.
 */
function pickMinute(day, startMin, endMin, opts) {
    const span = Math.max(1, endMin - startMin);
    const randomPick = () => atMinute(day, startMin + Math.floor(Math.random() * span));
    const gapMs = (opts.gapMinutes ?? 0) * 60000;
    const occupied = opts.occupied ?? [];
    if (gapMs <= 0 || occupied.length === 0)
        return randomPick();
    const clearance = (candidate) => {
        const ms = candidate.toMillis();
        return Math.min(...occupied.map((slot) => Math.abs(slot - ms)));
    };
    for (let i = 0; i < MAX_RANDOM_ATTEMPTS; i++) {
        const candidate = randomPick();
        if (clearance(candidate) >= gapMs)
            return candidate;
    }
    let best = atMinute(day, startMin);
    let bestClearance = clearance(best);
    for (let m = startMin + 1; m < endMin; m++) {
        const candidate = atMinute(day, m);
        const c = clearance(candidate);
        if (c > bestClearance) {
            best = candidate;
            bestClearance = c;
        }
    }
    return best;
}
function pickNextRun(windowStart, windowEnd, tz, daysAhead = 0, options = {}) {
    const startMin = toMinutes(windowStart);
    const endMin = toMinutes(windowEnd);
    const now = luxon_1.DateTime.now().setZone(tz);
    const nowMin = now.hour * 60 + now.minute;
    if (daysAhead === 0) {
        if (nowMin < startMin)
            return pickMinute(now, startMin, endMin, options);
        if (nowMin + 1 < endMin)
            return pickMinute(now, nowMin + 1, endMin, options);
        // Past window or under a minute left -- schedule tomorrow
        daysAhead = 1;
    }
    return pickMinute(now.plus({ days: daysAhead }), startMin, endMin, options);
}
