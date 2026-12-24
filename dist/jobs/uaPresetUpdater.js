"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runUaPresetCheck = runUaPresetCheck;
exports.startUaPresetUpdater = startUaPresetUpdater;
exports.compareVersions = compareVersions;
exports.parseUa = parseUa;
exports.platformOf = platformOf;
exports.matchPresetForUa = matchPresetForUa;
exports.planUaSync = planUaSync;
const database_1 = require("../db/database");
const notify_1 = require("./notify");

/**
 * Weekly UA preset version check (2026-12-22).
 * Updates the preset pool (settings.ua_presets), then syncs the global
 * default UA and any embywatch job whose own UA is an older version of the
 * same player/platform preset (jobs without their own UA follow the global,
 * so updating the pool alone would never reach them; keepalive jobs only
 * run every 7-15 days, so no staggering needed). Custom UAs matching no
 * preset are left alone. Notifies via the existing notify bot.
 * Rules: only-upgrade (never downgrade), replace just the version number in
 * the UA string (keep suffixes like CFNetwork/Darwin), keep old value on
 * any fetch/parse failure, notify only when something changed.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const LAST_CHECK_KEY = "ua_preset_last_check";

function getSetting(key) {
    return database_1.db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;
}
function setSetting(key, value) {
    database_1.db.prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(key, value);
}

/** Numeric dotted-version compare: >0 if a>b, <0 if a<b, 0 if equal. */
function compareVersions(a, b) {
    const parsePart = (s) => {
        const m = String(s).match(/^(\d+)(.*)$/);
        return m ? [parseInt(m[1], 10), m[2] || ""] : [0, String(s)];
    };
    const pa = String(a).split(".").map(parsePart);
    const pb = String(b).split(".").map(parsePart);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const [na, sa] = pa[i] ?? [0, ""];
        const [nb, sb] = pb[i] ?? [0, ""];
        if (na !== nb) return na - nb;
        if (sa !== sb) {
            if (!sa && sb) return 1; // 1.2.3 > 1.2.3-beta1
            if (sa && !sb) return -1;
            return sa.localeCompare(sb);
        }
    }
    return 0;
}

/** "Hills/1.11.0 (Android)" -> { name:"Hills", version:"1.11.0" } */
function parseUa(ua) {
    const m = String(ua ?? "").match(/^([A-Za-z][A-Za-z0-9]*)\/([0-9][0-9A-Za-z.\-]*)/);
    return m ? { name: m[1], version: m[2] } : null;
}
function withVersion(ua, version) {
    return String(ua).replace(/^([A-Za-z][A-Za-z0-9]*\/)[0-9][0-9A-Za-z.\-]*/, `$1${version}`);
}

/** Platform signature of a UA string / preset name / device name. */
function platformOf(str) {
    const s = String(str ?? "");
    if (/Android\s*TV/i.test(s)) return "android-tv";
    if (/CFNetwork|Darwin|iPhone|iPad|iOS|Mac/i.test(s)) return "apple";
    if (/Android/i.test(s)) return "android";
    if (/Windows/i.test(s)) return "windows";
    return null;
}

/**
 * Find the preset a UA belongs to: same player name, and when several
 * presets share that name (e.g. CapyPlayer Android vs iOS/Mac) the platform
 * signature must agree. No signature + several candidates = ambiguous,
 * returns null (treated as custom UA, never touched).
 */
function matchPresetForUa(ua, presets) {
    const cur = parseUa(ua);
    if (!cur) return null;
    const candidates = (presets ?? []).filter((p) => parseUa(p?.value)?.name === cur.name);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    const plat = platformOf(ua);
    if (!plat) return null;
    return candidates.find((p) => platformOf(`${p.name} ${p.value}`) === plat) ?? null;
}

/**
 * Pure sync plan against the (already updated) preset pool.
 * Input jobs: [{ id, config }] with config already parsed to an object.
 * Returns { global, jobUpdates, followGlobalCount } where global is null or
 * { preset, from, to, ua, deviceName } and jobUpdates entries are
 * { id, preset, from, to, config } with a copied, updated config.
 * Only-upgrade; a job keeps its own deviceName unless it clearly belongs to
 * another platform (or is empty and would fall back to a mismatched global).
 */
function planUaSync({ presets, globalUa, globalDeviceName, jobs }) {
    let global = null;
    const gPreset = matchPresetForUa(globalUa, presets);
    const gCur = parseUa(globalUa);
    if (gPreset && gCur) {
        const target = parseUa(gPreset.value).version;
        if (compareVersions(target, gCur.version) > 0) {
            global = {
                preset: gPreset.name, from: gCur.version, to: target,
                ua: withVersion(globalUa, target),
                deviceName: gPreset.deviceName || globalDeviceName || null,
            };
        }
    }
    const effectiveGlobalDevice = global?.deviceName ?? globalDeviceName ?? null;

    const jobUpdates = [];
    let followGlobalCount = 0;
    for (const job of jobs ?? []) {
        const cfg = job.config ?? {};
        const ownUa = typeof cfg.userAgent === "string" ? cfg.userAgent.trim() : "";
        if (!ownUa) { followGlobalCount++; continue; }
        const preset = matchPresetForUa(ownUa, presets);
        if (!preset) continue;
        const cur = parseUa(ownUa);
        const target = parseUa(preset.value).version;
        if (compareVersions(target, cur.version) <= 0) continue;
        const next = { ...cfg, userAgent: withVersion(ownUa, target) };
        const presetPlat = platformOf(`${preset.name} ${preset.value}`);
        const ownDevice = typeof cfg.deviceName === "string" ? cfg.deviceName.trim() : "";
        const effectiveDevice = ownDevice || effectiveGlobalDevice || "";
        if (preset.deviceName && presetPlat && platformOf(effectiveDevice) !== presetPlat) {
            next.deviceName = preset.deviceName;
        }
        jobUpdates.push({ id: job.id, preset: preset.name, from: cur.version, to: target, config: next });
    }
    return { global, jobUpdates, followGlobalCount };
}

async function fetchText(url, opts = {}) {
    const res = await fetch(url, {
        ...opts,
        headers: { "user-agent": "TGSign-UA-Preset-Check/1.0", ...(opts.headers ?? {}) },
        signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return res.text();
}
async function fetchJson(url) {
    return JSON.parse(await fetchText(url));
}

async function yumiloLatest() {
    const j = await fetchJson("https://api.github.com/repos/LLL198/Yumilo/releases/latest");
    const tag = String(j.tag_name ?? "").replace(/^v/i, "");
    if (!/^[0-9][0-9.]*$/.test(tag)) throw new Error(`Yumilo tag 解析失败: ${j.tag_name}`);
    return tag;
}
async function capyLatest() {
    const html = await fetchText("https://capyplayer.feifeiduck.cn/zh/changelog");
    // Headings look like 版本 1.2.1 (121008); a separate Android TV track
    // (版本 Android TV 1.1.6.42) is listed first, so take the max main-track version.
    const versions = [...html.matchAll(/版本([^0-9]{0,40})([0-9]+\.[0-9]+\.[0-9]+)/g)]
        .filter((m) => !/TV/i.test(m[1]))
        .map((m) => m[2]);
    if (versions.length === 0) throw new Error("CapyPlayer 更新日志版本解析失败");
    return versions.sort(compareVersions).at(-1);
}
async function itunesLatest(appId) {
    const j = await fetchJson(`https://itunes.apple.com/lookup?id=${appId}`);
    const v = j?.results?.[0]?.version;
    if (!v || !/^[0-9][0-9.]*$/.test(v)) throw new Error(`iTunes lookup ${appId} 无版本`);
    return v;
}
async function cuveeLatest(platform) {
    // Download endpoints 302 to files.cuvee.io/beta/<ver>-bNN/Cuvee-<ver>-...
    const res = await fetch(`https://cuvee.io/download/${platform}`, {
        method: "HEAD",
        redirect: "manual",
        headers: { "user-agent": "TGSign-UA-Preset-Check/1.0" },
        signal: AbortSignal.timeout(20000),
    });
    const loc = res.headers.get("location") ?? "";
    const m = loc.match(/Cuvee-([0-9]+\.[0-9]+\.[0-9]+)-/) ?? loc.match(/\/beta\/([0-9]+\.[0-9]+\.[0-9]+)-/);
    if (!m) throw new Error(`Cuvee ${platform} 跳转地址解析失败: ${loc}`);
    return m[1];
}

/** Preset-name matchers -> latest-version fetchers. Unlisted = manual upkeep
 *  (Hills/HillsLite/Yamby/SenPlayer Android/Forward: no official version API). */
const SOURCES = [
    { match: (n) => /^Yumilo\b/.test(n), label: "Yumilo GitHub Releases", fetch: yumiloLatest },
    { match: (n) => /^CapyPlayer\b/.test(n), label: "CapyPlayer 官网更新日志", fetch: capyLatest },
    { match: (n) => /^SenPlayer \(Mac\/iOS\)/.test(n), label: "iTunes Lookup SenPlayer", fetch: () => itunesLatest(6443975850) },
    { match: (n) => /^Cuvee \(Android\)/.test(n), label: "cuvee.io 下载跳转", fetch: () => cuveeLatest("android") },
    { match: (n) => /^Cuvee \(Windows\)/.test(n), label: "cuvee.io 下载跳转", fetch: () => cuveeLatest("windows") },
];

/** One-off manual alignments verified 2026-12-22 (no official API for these). */
const MANUAL_ONCE = [
    { name: "Hills (Android)", version: "1.12.0" },
    { name: "Yamby (Android TV)", version: "2.1.0.11" },
];
const MANUAL_FLAG = "migration:ua-presets-manual-20261222";
const CUVEE_FLAG = "migration:ua-cuvee-presets-added";
const CUVEE_PRESETS = [
    { name: "Cuvee (Android)", value: "Cuvee/1.0.3 (Android)", deviceName: "Android" },
    { name: "Cuvee (Windows)", value: "Cuvee/1.0.3 (Windows)", deviceName: "Windows" },
];

let inFlightUaCheck = null;
async function runUaPresetCheck(opts = {}) {
    if (inFlightUaCheck)
        return inFlightUaCheck;
    inFlightUaCheck = _runUaPresetCheck(opts).finally(() => {
        inFlightUaCheck = null;
    });
    return inFlightUaCheck;
}
async function _runUaPresetCheck({ force = false, notify = true } = {}) {
    const last = getSetting(LAST_CHECK_KEY);
    if (!force && last && Date.now() - Date.parse(last) < WEEK_MS) {
        return { skipped: true, last };
    }
    let presets;
    try {
        presets = JSON.parse(getSetting("ua_presets") ?? "[]");
        if (!Array.isArray(presets)) throw new Error("ua_presets 不是数组");
    } catch (err) {
        console.error("[ua-presets] 预设池解析失败，保持原样:", err.message);
        return { error: err.message };
    }

    const changes = [];
    const applyVersion = (preset, newVersion, sourceLabel) => {
        const cur = parseUa(preset.value);
        if (!cur) return;
        if (compareVersions(newVersion, cur.version) > 0) {
            preset.value = withVersion(preset.value, newVersion);
            changes.push({ name: preset.name, from: cur.version, to: newVersion, source: sourceLabel });
        }
    };

    const pendingFlags = [];
    // One-off: add Cuvee presets (once, respects later user deletion)
    if (!getSetting(CUVEE_FLAG)) {
        for (const p of CUVEE_PRESETS) {
            if (!presets.some((x) => x.name === p.name)) {
                presets.push({ ...p });
                changes.push({ name: p.name, from: "（新增预设）", to: parseUa(p.value).version, source: "cuvee.io" });
            }
        }
        pendingFlags.push(CUVEE_FLAG);
    }
    // One-off manual alignments (only-up still applies)
    if (!getSetting(MANUAL_FLAG)) {
        for (const m of MANUAL_ONCE) {
            const p = presets.find((x) => x.name === m.name);
            if (p) applyVersion(p, m.version, "手动核实 2026-12-22");
        }
        pendingFlags.push(MANUAL_FLAG);
    }

    // Automatic sources, one fetch per source shared across matched presets
    let sourcesAttempted = 0;
    let sourcesSucceeded = 0;
    for (const src of SOURCES) {
        const targets = presets.filter((p) => src.match(p.name ?? ""));
        if (targets.length === 0) continue;
        sourcesAttempted++;
        try {
            const latest = await src.fetch();
            sourcesSucceeded++;
            for (const p of targets) applyVersion(p, latest, src.label);
        } catch (err) {
            console.warn(`[ua-presets] ${src.label} 检查失败，保持旧值:`, err.message);
        }
    }
    const allSourcesFailed = sourcesAttempted > 0 && sourcesSucceeded === 0;

    // Sync global default + jobs pinned to an older version of a preset.
    // Runs against the current pool every check, so a manually edited preset
    // also propagates; idempotent and only-upgrade.
    let sync = { global: null, jobUpdates: [], followGlobalCount: 0 };
    try {
        const rows = database_1.db.prepare(
            "SELECT id, config FROM jobs WHERE job_type = 'embywatch' AND (retired IS NULL OR retired = '')"
        ).all();
        const jobs = rows.map((r) => {
            let config = {};
            try { config = JSON.parse(r.config || "{}") ?? {}; } catch { config = {}; }
            return { id: r.id, config };
        });
        sync = planUaSync({
            presets,
            globalUa: getSetting("default_ua") ?? "",
            globalDeviceName: getSetting("default_device_name") ?? "",
            jobs,
        });
    } catch (err) {
        console.warn("[ua-presets] 全局/任务同步计划失败，保持原样:", err.message);
    }

    const applySync = database_1.db.transaction(() => {
        if (changes.length > 0) setSetting("ua_presets", JSON.stringify(presets));
        const nowIso = new Date().toISOString();
        for (const flag of pendingFlags)
            setSetting(flag, nowIso);
        if (sync.global) {
            setSetting("default_ua", sync.global.ua);
            if (sync.global.deviceName) setSetting("default_device_name", sync.global.deviceName);
        }
        const upd = database_1.db.prepare("UPDATE jobs SET config = ? WHERE id = ?");
        for (const u of sync.jobUpdates) upd.run(JSON.stringify(u.config), u.id);
    });
    applySync();
    // Every source failed (e.g. network down): do not stamp last_check, so the
    // daily tick retries tomorrow instead of silently waiting another week.
    if (allSourcesFailed) {
        console.warn(`[ua-presets] 全部 ${sourcesAttempted} 个来源检查失败，不更新 last_check，明日重试`);
    } else {
        setSetting(LAST_CHECK_KEY, new Date().toISOString());
    }
    console.log(`[ua-presets] 检查完成，更新 ${changes.length} 个预设` +
        (sync.global ? `，全局 UA ${sync.global.preset} ${sync.global.from}→${sync.global.to}` : "") +
        `，同步 ${sync.jobUpdates.length} 个单独设置 UA 的任务`,
        changes.map((c) => `${c.name} ${c.from}→${c.to}`).join("; "));

    if (notify && (changes.length > 0 || sync.global || sync.jobUpdates.length > 0)) {
        const lines = changes.map((c) => `• 预设 ${c.name}：${c.from} → ${c.to}`);
        if (sync.global) {
            lines.push(`• 全局 UA 已同步 ${sync.global.preset}：${sync.global.from} → ${sync.global.to}` +
                `（影响 ${sync.followGlobalCount} 个跟随全局的保号任务）`);
        }
        if (sync.jobUpdates.length > 0) {
            const byPreset = {};
            for (const u of sync.jobUpdates) {
                const k = `${u.preset} ${u.from} → ${u.to}`;
                byPreset[k] = (byPreset[k] ?? 0) + 1;
            }
            for (const [k, n] of Object.entries(byPreset)) {
                lines.push(`• 单独设置 UA 的任务已同步 ${n} 个：${k}`);
            }
        }
        const msg = `【UA 已自动更新】\n${lines.join("\n")}`;
        try {
            const cfg = (0, notify_1.getNotifyConfig)();
            if (cfg.botToken && cfg.botTarget) {
                await (0, notify_1.sendBotNotify)(cfg.botToken, cfg.botTarget, msg);
            } else {
                console.warn("[ua-presets] 通知 bot 未配置，跳过通知");
            }
        } catch (err) {
            console.warn("[ua-presets] 通知发送失败:", err.message);
        }
    }
    return { changes, global: sync.global, jobUpdates: sync.jobUpdates, followGlobalCount: sync.followGlobalCount };
}

function startUaPresetUpdater() {
    const tick = () => {
        runUaPresetCheck().catch((err) =>
            console.error("[ua-presets] 定时检查异常:", err.message));
    };
    // First check shortly after boot (no-op if checked within the week),
    // then re-evaluate daily; the weekly gate lives in runUaPresetCheck.
    setTimeout(tick, 60 * 1000).unref?.();
    setInterval(tick, 24 * 60 * 60 * 1000).unref?.();
    console.log("[ua-presets] 每周自动查新版已启用（更新预设池+同步全局与任务 UA+通知）");
}
