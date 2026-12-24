// API 客户端：baseURL /api，Bearer token 存 localStorage，401 回登录页
let onUnauthorized = null
export function setUnauthorizedHandler(fn) { onUnauthorized = fn }


// 第三方英文错误（Telegram/Emby/网络等原始报错）映射成中文，未知英文错误加「操作失败：」前缀保留原文
const ERROR_MAP = [
  [/PHONE_CODE_INVALID/i, '验证码不正确，请核对后重新输入'],
  [/PHONE_CODE_EXPIRED/i, '验证码已过期，请重新发送验证码'],
  [/PHONE_NUMBER_INVALID/i, '手机号格式不对或未注册 Telegram，请检查后重试'],
  [/PHONE_NUMBER_BANNED/i, '该手机号已被 Telegram 封禁'],
  [/SESSION_PASSWORD_NEEDED|2FA|two.?factor/i, '该账号开启了两步验证，请输入两步验证密码'],
  [/PASSWORD_HASH_INVALID/i, '两步验证密码不正确'],
  [/FLOOD_WAIT_(\d+)|FLOOD/i, 'Telegram 限流了，请稍等一会儿再试（操作太频繁）'],
  [/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/i, '登录会话已失效（可能被退出或账号被封），请重新登录认证'],
  [/ACCOUNT_FROZEN/i, '账号已被 Telegram 冻结，请重新登录认证'],
  [/USER_ALREADY_PARTICIPANT|ALREADY_PARTICIPANT/i, '账号已经是该群组/频道成员了'],
  [/INVITE_REQUEST_SENT/i, '加入申请已发送，等待管理员审批'],
  [/CHANNEL_PRIVATE/i, '该频道/群组是私有的，账号无权访问'],
  [/USERNAME_NOT_OCCUPIED|USERNAME_INVALID/i, '该用户名不存在或格式不对，请检查后重试'],
  [/CHAT_WRITE_FORBIDDEN/i, '该会话禁止发言（可能被禁言或无发言权限）'],
  [/USER_BANNED_IN_CHANNEL/i, '账号在该群组/频道已被封禁'],
  [/PEER_ID_INVALID/i, '找不到该用户/会话，请刷新列表再试'],
  [/MSG_ID_INVALID|MESSAGE_ID_INVALID/i, '消息不存在或已被删除'],
  [/BOT_RESPONSE_TIMEOUT/i, '机器人超时未回复，请稍后重试'],
  [/Failed to fetch|NetworkError|network error/i, '网络连接失败，请检查网络后重试'],
  [/ECONNREFUSED/i, '连接被拒绝：目标服务没在运行或端口不对'],
  [/ECONNRESET|socket hang up/i, '连接被中断，请稍后重试'],
  [/ETIMEDOUT|timed? ?out/i, '连接超时：目标无响应，请检查网络或代理'],
  [/ENOTFOUND|getaddrinfo/i, '域名解析失败，请检查地址是否写对、DNS 是否正常'],
  [/certificate|SSL|TLS/i, '证书校验失败，请检查目标站点的 HTTPS 证书'],
  [/401|Unauthorized/i, '未授权：账号密码不对或登录已过期'],
  [/403|Forbidden/i, '无权限访问：账号权限不足或被对方拒绝'],
  [/404|Not Found/i, '找不到要访问的内容，可能已被删除'],
  [/429|Too Many Requests/i, '请求太频繁被限流，请稍后再试'],
  [/50[0-9]|Internal Server Error|Bad Gateway|Service Unavailable/i, '对方服务器出错，请稍后重试'],
]
export function translateError(msg) {
  if (!msg) return msg
  const s = String(msg)
  if (/[\u4e00-\u9fff]/.test(s)) return s
  for (const [re, zh] of ERROR_MAP) {
    if (re.test(s)) return `${zh}（原文：${s}）`
  }
  return `操作失败：${s}`
}

export async function api(path, options = {}) {
  const token = localStorage.getItem('token')
  const headers = { ...(options.headers || {}) }
  if (token) headers.Authorization = `Bearer ${token}`
  let body = options.body
  if (body !== undefined && !(body instanceof Blob) && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(`/api${path}`, { ...options, headers, body })
  } catch (e) {
    throw new Error(translateError(e && e.message))
  }
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    localStorage.removeItem('token')
    if (onUnauthorized) onUnauthorized()
    throw new Error('登录已过期，请重新登录')
  }
  if (res.status === 204) return null
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const err = new Error(translateError((data && data.error) || `请求失败 (${res.status})`))
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}
export const get = (p) => api(p)
export const post = (p, body) => api(p, { method: 'POST', body })
export const put = (p, body) => api(p, { method: 'PUT', body })
export const del = (p) => api(p, { method: 'DELETE' })
export const patch = (p, body) => api(p, { method: 'PATCH', body })
