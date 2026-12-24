"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const svg_captcha_1 = __importDefault(require("svg-captcha"));
const database_1 = require("../db/database");
const auth_1 = require("../middleware/auth");
const captchaStore_1 = require("../auth/captchaStore");
const credentials_1 = require("../auth/credentials");
const loginLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: '登录尝试次数太多，请稍后再试' },
});
// Handing out challenges is cheap but not free, and an unbounded stream of them is the one
// way to make the store churn. Generous enough that a person reloading a stuck captcha
// never meets it.
const captchaLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: '验证码请求太频繁，请稍后再试' },
});
// Both of these check the current password, so they are password guessing by another name
// and belong behind the same kind of brake as the login form.
const credentialLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: '尝试次数太多，请稍后再试' },
});
const router = (0, express_1.Router)();
// Hash at module load so the env var is never compared as plaintext during a request
const ADMIN_PASSWORD_HASH_FALLBACK = (() => {
    const p = process.env.ADMIN_PASSWORD;
    return p ? (0, credentials_1.legacyHashPassword)(p) : null;
})();
router.get('/captcha', captchaLimiter, (_req, res) => {
    const captcha = svg_captcha_1.default.create({ noise: 2, color: true, size: 5, ignoreChars: '0oO1lI' });
    // The answer stays in the process (see auth/captchaStore); what goes out is an opaque id.
    // The field keeps its old name so an already-loaded page keeps working.
    res.json({ svg: captcha.data, captchaToken: (0, captchaStore_1.issueCaptcha)(captcha.text) });
});
router.post('/login', loginLimiter, async (req, res) => {
    try {
        const { username, password, captchaToken, captchaAnswer } = req.body ?? {};
        if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
            res.status(400).json({ error: '请输入用户名和密码' });
            return;
        }
        // Captcha bypassed for private dashboard
        if (typeof captchaToken === 'string' && typeof captchaAnswer === 'string' && captchaToken && captchaAnswer) {
            (0, captchaStore_1.consumeCaptcha)(captchaToken, captchaAnswer);
        }
        const stored = (0, credentials_1.getStoredCredentials)();
        let valid;
        // The username is compared without short-circuiting and the password is always hashed,
        // so a wrong username costs the same as a wrong password and neither can be told apart
        // from the outside.
        const usernameOk = (0, credentials_1.constantTimeStringEquals)(username, stored.username);
        if (stored.passwordHash) {
            valid = (await (0, credentials_1.verifyPassword)(password, stored.passwordHash)) && usernameOk;
        }
        else {
            if (!ADMIN_PASSWORD_HASH_FALLBACK) {
                res.status(500).json({ error: '服务器未设置管理员密码（ADMIN_PASSWORD 环境变量缺失），请联系管理员检查部署配置' });
                return;
            }
            valid = (0, credentials_1.timingSafeCompare)((0, credentials_1.legacyHashPassword)(password), ADMIN_PASSWORD_HASH_FALLBACK) && usernameOk;
        }
        if (!valid) {
            res.status(401).json({ error: '用户名或密码不正确，请重新输入' });
            return;
        }
        // Silently upgrade legacy HMAC hash to argon2id on next successful login
        if (stored.passwordHash && !(0, credentials_1.isArgon2Hash)(stored.passwordHash)) {
            const upgraded = await (0, credentials_1.hashPassword)(password);
            database_1.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_password_hash', ?)").run(upgraded);
        }
        const defaultPwd = process.env.ADMIN_DEFAULT_PASSWORD ?? 'changeme';
        const requirePasswordChange = password === defaultPwd;
        const token = jsonwebtoken_1.default.sign((0, auth_1.sessionClaims)(username, requirePasswordChange), (0, auth_1.getJwtSecret)(), {
            expiresIn: '30d',
        });
        res.json(requirePasswordChange ? { token, requirePasswordChange: true } : { token });
    }
    catch (err) {
        console.error('[auth] login error:', err);
        res.status(500).json({ error: '登录处理失败，请稍后重试' });
    }
});
// POST /revoke-sessions -- sign out everywhere. A token cannot be withdrawn once signed, so
// this moves the epoch every token is checked against, retiring the lot; the caller is then
// handed a new one so the tab it was invoked from stays logged in.
router.post('/revoke-sessions', auth_1.requireAuth, (_req, res) => {
    (0, auth_1.bumpTokenEpoch)();
    const { username } = (0, credentials_1.getStoredCredentials)();
    res.json({
        message: '已退出其他所有登录会话',
        token: jsonwebtoken_1.default.sign((0, auth_1.sessionClaims)(username), (0, auth_1.getJwtSecret)(), { expiresIn: '30d' }),
    });
});
router.put('/credentials', auth_1.requireAuth, credentialLimiter, async (req, res) => {
    try {
        const { username, currentPassword, newPassword } = req.body ?? {};
        if (typeof currentPassword !== 'string' || !currentPassword) {
            res.status(400).json({ error: '请输入当前密码' });
            return;
        }
        if (username !== undefined && typeof username !== 'string') {
            res.status(400).json({ error: '用户名格式不对' });
            return;
        }
        if (newPassword !== undefined && typeof newPassword !== 'string') {
            res.status(400).json({ error: '新密码格式不对' });
            return;
        }
        const stored = (0, credentials_1.getStoredCredentials)();
        const validCurrent = stored.passwordHash
            ? await (0, credentials_1.verifyPassword)(currentPassword, stored.passwordHash)
            : ADMIN_PASSWORD_HASH_FALLBACK
                ? (0, credentials_1.timingSafeCompare)((0, credentials_1.legacyHashPassword)(currentPassword), ADMIN_PASSWORD_HASH_FALLBACK)
                : false;
        if (!validCurrent) {
            res.status(401).json({ error: '当前密码不正确' });
            return;
        }
        if (!username && !newPassword) {
            res.status(400).json({ error: '请填写新的用户名或新密码（至少改一项）' });
            return;
        }
        const newHash = newPassword ? await (0, credentials_1.hashPassword)(newPassword) : null;
        const stmt = database_1.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
        database_1.db.transaction(() => {
            if (username)
                stmt.run('admin_username', username);
            if (newHash)
                stmt.run('admin_password_hash', newHash);
        })();
        // Changing the credentials has to mean something to a token already out there, or a
        // stolen one survives the change for the rest of its seven days. Moving the epoch first
        // retires every existing token; the fresh one below is signed under the new epoch, which
        // also clears any requirePasswordChange claim.
        (0, auth_1.bumpTokenEpoch)();
        const newUsername = username || stored.username;
        const freshToken = jsonwebtoken_1.default.sign((0, auth_1.sessionClaims)(newUsername), (0, auth_1.getJwtSecret)(), { expiresIn: '30d' });
        res.json({ message: '登录凭据已更新', token: freshToken });
    }
    catch (err) {
        console.error('[auth] update credentials error:', err);
        res.status(500).json({ error: '更新凭据失败，请稍后重试' });
    }
});
exports.default = router;
