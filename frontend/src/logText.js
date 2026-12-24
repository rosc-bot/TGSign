// 日志文案中文化：历史日志（英文 message / 步骤 label·result·error）展示层翻译，
// 与后端新日志的中文源头文案保持一致。原文由调用方以小字保留（logTextParts）。
import { translateError } from './api.js'

const sec = (ms) => {
  const n = Number(ms)
  if (!Number.isFinite(n)) return ms
  return n % 1000 === 0 ? `${n / 1000} 秒` : `${(n / 1000).toFixed(1)} 秒`
}

// 网络错误码 -> 直观中文
function netCause(s) {
  if (!s) return ''
  if (/ECONNREFUSED/i.test(s)) return '连接被拒绝，代理或服务器没在运行'
  if (/EHOSTUNREACH/i.test(s)) return '主机不可达，网络或线路不通'
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(s)) return '域名解析失败，地址可能写错或 DNS 异常'
  if (/ETIMEDOUT|timed? ?out/i.test(s)) return '连接超时，对方无响应'
  if (/ECONNRESET|socket hang up/i.test(s)) return '连接被对方中断'
  if (/certificate|SSL|TLS/i.test(s)) return '证书校验失败'
  return ''
}

const RULES = [
  // 运行中 / 终态
  [/^Manual run$/i, () => '手动触发，正在执行'],
  [/^Scheduled$/i, () => '定时调度，正在执行'],
  [/^Running$/i, () => '正在执行'],
  [/^Pending$/i, () => '等待执行'],
  [/^Skipped$/i, () => '已跳过'],
  [/^Cancelled$/i, () => '已取消'],
  // 成功
  [/^Completed$/i, () => '执行完成'],
  [/^Completed\s*·\s*(.+)$/i, (m) => `执行完成，但有提醒：${m[1].replace(/^(⚠|Warning:)\s*/, '')}`],
  // 机器人回复类
  [/^Timed out after (\d+)ms waiting for bot reply$/i,
    (m) => `等机器人回复超时（${sec(m[1])}），机器人没回应`],
  [/^Expected success indicator "(.+)" not found in (?:the )?response$/i,
    (m) => `机器人回复里没找到『${m[1]}』，可能已签过或回复格式变了`],
  [/^Expected success indicator "(.+)" not found in the Mini App page$/i,
    (m) => `Mini App 页面里没找到『${m[1]}』，可能已签过或页面格式变了`],
  [/^Expected success indicator "(.+)" not found on the page$/i,
    (m) => `页面里没找到『${m[1]}』，可能已签过或页面格式变了`],
  [/^Expected reply not received within (\d+)ms$/i,
    (m) => `等预期回复超时（${sec(m[1])}），机器人没按预期回复`],
  [/^Button "(.+)" click timed out \(BOT_RESPONSE_TIMEOUT\) with no response$/i,
    (m) => `点击按钮『${m[1]}』后机器人超时无响应`],
  [/^Button "(.+)" 点击后超时无响应/i,
    (m) => `点击按钮『${m[1]}』后机器人超时无响应`],
  [/^未找到成功标志 "(.+)"\s*（回复中没有）$/,
    (m) => `机器人回复里没找到『${m[1]}』，可能已签过或回复格式变了`],
  [/^未找到成功标志 "(.+)"\s*（Mini App 页面中没有）$/,
    (m) => `Mini App 页面里没找到『${m[1]}』，可能已签过或页面格式变了`],
  [/^未找到成功标志 "(.+)"\s*（页面中没有）$/,
    (m) => `页面里没找到『${m[1]}』，可能已签过或页面格式变了`],
  [/^未在时限内收到预期回复，时限\s*(\d+)ms$/,
    (m) => `等预期回复超时（${sec(m[1])}），机器人没按预期回复`],
  [/^未在时限内收到回复，时限\s*(\d+)ms$/,
    (m) => `等机器人回复超时（${sec(m[1])}），机器人没回应`],
  // Emby 类
  [/^Cannot reach Emby server at (\S+?)(?:\s*—\s*(.+))?$/i,
    (m) => `连不上 Emby 服务器${netCause(m[2]) ? `（${netCause(m[2])}）` : ''}：${m[1]}`],
  [/^连不上 Emby 服务器：\s*(\S+?)(?:\s*—\s*(.+))?$/,
    (m) => `连不上 Emby 服务器${netCause(m[2]) ? `（${netCause(m[2])}）` : ''}：${m[1]}`],
  [/^Emby \w+ \S+ → (\d+)(?:\s+\w[\w ]*)?\s*:\s*(.+)$/i,
    (m) => `Emby 登录失败（${m[1]}）：${/access denied/i.test(m[2]) ? '访问被拒绝，账号无权限或被服务器拒绝' : m[2]}`],
  // 步骤 label
  [/^Send to (.+?):\s*"(.*)"$/i, (m) => `发送给 ${m[1]}：「${m[2]}」`],
  [/^Send:\s*"(.*)"$/i, (m) => `发送：「${m[1]}」`],
  [/^Wait reply \(max (\d+)ms\)\s*(?:\[success:\s*"(.*?)"\])?\s*(?:\[fail:\s*"(.*?)"\])?$/i,
    (m) => `等待回复（最多 ${sec(m[1])}${m[2] ? `，成功标志「${m[2]}」` : ''}${m[3] ? `，失败标志「${m[3]}」` : ''}）`],
  [/^Open Mini App "(.+)" from (.+)$/i, (m) => `打开 Mini App『${m[1]}』（来自 ${m[2]}）`],
  [/^Open Mini App (\S+)$/i, (m) => `打开 Mini App：${m[1]}`],
  [/^Open "(.+)" \((.+) menu button\)$/i, (m) => `打开『${m[1]}』（${m[2]} 的菜单按钮）`],
  [/^Open (\S+)(?: \((\d+) page steps?\))?$/i,
    (m) => `打开网页：${m[1]}${m[2] ? `（${m[2]} 个页面步骤）` : ''}`],
  [/^Enter captcha(.*)$/i, (m) => `输入验证码${m[1] || ''}`],
  [/^Delay (\d+)ms$/i, (m) => `等待 ${sec(m[1])}`],
  [/^Click button "(.+)" from (.+)$/i, (m) => `点击按钮『${m[1]}』（来自 ${m[2]}）`],
  [/^Click button "(.+)"$/i, (m) => `点击按钮『${m[1]}』`],
  [/^Join group:\s*(.+)$/i, (m) => `加入群组：${m[1]}`],
  [/^Subscribe to channel:\s*(.+)$/i, (m) => `订阅频道：${m[1]}`],
  // 步骤 result
  [/^Sent:\s*"(.*)"$/i, (m) => `已发送：「${m[1]}」`],
  [/^Sent$/i, () => '已发送'],
  [/^Received (\d+) message\(s\)$/i, (m) => `收到 ${m[1]} 条回复`],
  [/^Done$/i, () => '已完成'],
  [/^Replied$/i, () => '已回复'],
  [/^OK$/i, () => '成功'],
  [/^Clicked (\d+) button\(s\):\s*(.+)$/i, (m) => `已点击 ${m[1]} 个按钮：${m[2]}`],
  [/^Clicked "(.+)"$/i, (m) => `已点击『${m[1]}』`],
  [/^Opened "(.+)"$/i, (m) => `已打开『${m[1]}』`],
  [/^Followed deep link:\s*(.+)$/i, (m) => `已跟随深链：${m[1]}`],
  [/^Followed link "(.+)":\s*(.+)$/i, (m) => `已跟随链接『${m[1]}』：${m[2]}`],
  [/^Joined via invite link$/i, () => '已通过邀请链接加入'],
  [/^Joined$/i, () => '已加入'],
  [/^Already a member \(verified\)$/i, () => '已经是成员（已确认）'],
  [/^Already a member$/i, () => '已经是成员'],
  [/^Subscribed via invite link$/i, () => '已通过邀请链接订阅'],
  [/^Subscribed$/i, () => '已订阅'],
  [/^Already subscribed \(verified\)$/i, () => '已经订阅（已确认）'],
  [/^Already subscribed$/i, () => '已经订阅'],
  [/^Join request sent \(pending approval\)$/i, () => '加入申请已发送，等待管理员审批'],
]

// 步骤结果的英文后缀（验证类）
function translateSuffix(s) {
  return s
    .replace(/\s*\(no verification prompt\)$/i, '（无验证提示）')
    .replace(/\s*\(verification button not clickable\)$/i, '（验证按钮点不了）')
    .replace(/\s*\(verification button 不存在\)$/i, '（验证按钮不存在）')
    .replace(/\s*\+ verify clicked \(no bot confirmation\)$/i, '，已点验证（机器人未确认）')
    .replace(/\s*\+ verified$/i, '，已验证')
}

/** 翻译一条日志文案，返回 { zh, original }，original 仅在与 zh 不同时给出（小字保留） */
export function logTextParts(msg) {
  if (msg == null || msg === '') return { zh: '', original: '' }
  const s = String(msg).trim()
  for (const [re, fn] of RULES) {
    const m = s.match(re)
    if (m) {
      const zh = fn(m)
      return { zh, original: zh === s ? '' : s }
    }
  }
  const suffixed = translateSuffix(s)
  if (suffixed !== s) {
    return { zh: suffixed, original: s }
  }
  if (/[\u4e00-\u9fff]/.test(s)) return { zh: s, original: '' }
  // 未知英文：走第三方错误映射（带原文），纯状态词不加「操作失败」前缀
  const t = translateError(s)
  return { zh: t, original: t === s ? '' : s }
}

export function translateLogText(msg) {
  return logTextParts(msg).zh
}
