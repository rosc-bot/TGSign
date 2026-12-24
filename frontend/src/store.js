import { reactive } from 'vue'
import { get, translateError } from './api.js'

export const store = reactive({
  loggedIn: !!localStorage.getItem('token'),
  tab: 'dashboard',
  loading: false,
  accounts: [],
  jobs: [],
  logs: [],
  status: [],
  settings: {},
  aiSuppliers: [],
  proxyProviders: [],
  templates: [],
  toasts: [],
  confirmState: null,
  runningJobs: {}, // jobId -> true 执行中
  logDate: '',
  jobPreset: null, // 首页保号汇总直达任务筛选 // 日志页按日过滤（北京时间 YYYY-MM-DD），空 = 全部
})

// 跳到日志页并按某天过滤（签到日历/异常入口用）
export function goLogs(date = '') {
  store.logDate = date
  store.tab = 'logs'
  window.scrollTo({ top: 0 })
}
export function bjToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
}

let toastId = 0
export function toast(message, type = 'success') {
  const id = ++toastId
  store.toasts.push({ id, message, type })
  setTimeout(() => {
    const i = store.toasts.findIndex(t => t.id === id)
    if (i >= 0) store.toasts.splice(i, 1)
  }, 3500)
}
export function toastError(e, fallback = '操作失败') {
  toast(translateError(e && e.message) || fallback, 'error')
}

// 通用确认弹窗，返回 Promise<boolean>
export function confirmDialog({ title, message, confirmText = '确认', danger = false }) {
  return new Promise(resolve => {
    store.confirmState = { title, message, confirmText, danger, resolve }
  })
}
export function resolveConfirm(v) {
  if (store.confirmState) { store.confirmState.resolve(v); store.confirmState = null }
}

const asArray = (d) => Array.isArray(d) ? d : (d && d.items) || []

export async function loadAll() {
  store.loading = true
  try {
    // One failing endpoint must not blank the whole console: settle each
    // independently and keep the previous value for whatever failed.
    const r = await Promise.allSettled([
      get('/accounts'), get('/jobs'), get('/logs?limit=200'), get('/status'),
      get('/settings'), get('/ai-suppliers'), get('/settings/proxy-providers'), get('/templates')
    ])
    const v = (i) => (r[i].status === 'fulfilled' ? r[i].value : undefined)
    if (r[0].status === 'fulfilled') store.accounts = asArray(v(0))
    if (r[1].status === 'fulfilled') store.jobs = asArray(v(1))
    if (r[2].status === 'fulfilled') store.logs = asArray(v(2))
    if (r[3].status === 'fulfilled') store.status = asArray(v(3))
    if (r[4].status === 'fulfilled') store.settings = v(4) || {}
    if (r[5].status === 'fulfilled') store.aiSuppliers = asArray(v(5))
    if (r[6].status === 'fulfilled') store.proxyProviders = (v(6) && v(6).providers) || []
    if (r[7].status === 'fulfilled') store.templates = asArray(v(7))
    const okCount = r.filter(x => x.status === 'fulfilled').length
    if (okCount === 0 && store.loggedIn) {
      throw new Error('数据加载失败，请检查网络连接或服务状态')
    }
  } finally {
    store.loading = false
  }
}
export async function loadJobs() { store.jobs = asArray(await get('/jobs')) }
export async function loadLogs() { store.logs = asArray(await get('/logs?limit=200')) }
export function isValidWindow(start, end) {
  return Number.isInteger(start) && Number.isInteger(end) &&
    start >= 0 && start < 2400 && end > 0 && end <= 2400 &&
    start < end && start % 100 < 60 && (end === 2400 || end % 100 < 60)
}
export async function loadStatus() { store.status = asArray(await get('/status')) }
export async function loadAccounts() { store.accounts = asArray(await get('/accounts')) }
export async function loadTemplates() { store.templates = asArray(await get('/templates')) }
export async function loadSettings() { store.settings = (await get('/settings')) || {} }

// 今日统计（北京时间）
export function todayStats() {
  const today = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
  const isToday = (l) => new Date(l.ranAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) === today
  let success = 0, running = 0
  const byJob = new Map()
  for (const l of store.logs) {
    if (!isToday(l)) continue
    if (l.status === 'success') success++
    if (l.status === 'running') running++
    const cur = byJob.get(l.jobId) || { fail: null, lastFailAt: 0, okAt: 0 }
    const t = new Date(l.ranAt).getTime() || 0
    if (l.status === 'failed' && t >= cur.lastFailAt) { cur.fail = l; cur.lastFailAt = t }
    if (l.status === 'success' && t >= cur.okAt) cur.okAt = t
    byJob.set(l.jobId, cur)
  }
  // A job that failed earlier today but succeeded afterwards is recovered, not
  // an outage: keep it out of the alert count and list it as 已恢复.
  const failedJobs = [], recovered = []
  for (const [jobId, s] of byJob) {
    if (!s.fail) continue
    if (s.okAt && s.okAt >= s.lastFailAt) recovered.push({ jobId, jobName: s.fail.jobName, failAt: s.fail.ranAt, okAt: s.okAt })
    else failedJobs.push(s.fail)
  }
  return { success, failed: failedJobs.length, running, failedJobs, recovered }
}

export function parseConfig(job) {
  if (!job) return {}
  if (typeof job.config === 'object' && job.config) return job.config
  try { return JSON.parse(job.config || '{}') } catch { return {} }
}
export function proxies() {
  try { return JSON.parse(store.settings.proxies || '[]') } catch { return [] }
}
export function fmtTime(v) {
  if (!v) return '—'
  const d = new Date(v)
  if (isNaN(d)) return String(v)
  return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}
export function fmtWindow(job) {
  const f = (n) => String(n ?? '').padStart(4, '0')
  return `${f(job.scheduleWindowStart)}-${f(job.scheduleWindowEnd)}`
}
export const JOB_TYPES = {
  checkin: { label: 'TG签到', emoji: '⚡', cls: 'bg-sky-400/10 text-sky-300 border-sky-400/40' },
  embywatch: { label: 'Emby观影', emoji: '🎬', cls: 'bg-purple-400/10 text-purple-300 border-purple-300/40' },
  custom: { label: '自定义', emoji: '🛠️', cls: 'bg-amber-400/10 text-amber-300 border-amber-300/40' },
  autoreg: { label: '抢注', emoji: '🚀', cls: 'bg-rose-400/10 text-rose-300 border-rose-400/40' }
}

// 保号健康度：按周期上限判断距上次成功是否临近/超期
export function embyHealth(job, nextRunAt) {
  const cycleMax = job.runEveryDaysMax || job.runEveryDays || 1
  const cycleMin = job.runEveryDays || 1
  const base = job.lastSuccessAt ? new Date(job.lastSuccessAt).getTime() : null
  const daysSince = base ? Math.max(0, Math.floor((Date.now() - base) / 86400000)) : null
  const daysToNext = nextRunAt ? Math.max(0, Math.ceil((new Date(nextRunAt).getTime() - Date.now()) / 86400000)) : null
  let level = 'ok', label = '正常'
  if (!job.enabled) { level = 'paused'; label = '已暂停' }
  else if (daysSince === null || daysSince > cycleMax) { level = 'overdue'; label = '已超期' }
  else if (daysSince >= cycleMax - 2) { level = 'soon'; label = '临近到期' }
  const pct = daysSince === null ? 100 : Math.min(100, Math.round(daysSince / cycleMax * 100))
  return { cycleMin, cycleMax, daysSince, daysToNext, level, label, pct }
}
export function goJobsPreset(type, health = 'all') {
  store.jobPreset = { type, health, at: Date.now() }
  store.tab = 'jobs'
  window.scrollTo({ top: 0 })
}
