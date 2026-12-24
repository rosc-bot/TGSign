<template>
  <div class="space-y-5">
    <!-- Hero 仪表盘 -->
    <section class="relative overflow-hidden rounded-[1.8rem] border border-sky-400/20 p-6 sm:p-8 shadow-2xl shadow-black/50"
      style="background: linear-gradient(135deg, rgba(14,165,233,.22), rgba(99,102,241,.16) 45%, rgba(16,185,129,.10)), linear-gradient(160deg, rgba(255,255,255,.06), rgba(255,255,255,.02));">
      <div class="absolute -top-24 right-0 w-80 h-80 rounded-full bg-sky-400/20 blur-3xl pointer-events-none"></div>
      <div class="relative flex flex-wrap items-center gap-7">
        <!-- 大号完成率环 -->
        <div class="relative w-[168px] h-[168px] shrink-0 mx-auto sm:mx-0">
          <svg viewBox="0 0 120 120" class="w-[168px] h-[168px] -rotate-90">
            <defs>
              <linearGradient id="rateGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#38bdf8" />
                <stop offset="55%" stop-color="#818cf8" />
                <stop offset="100%" stop-color="#34d399" />
              </linearGradient>
            </defs>
            <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(148,163,184,.18)" stroke-width="11" />
            <circle cx="60" cy="60" r="52" fill="none" stroke="url(#rateGrad)" stroke-width="11" stroke-linecap="round"
              :stroke-dasharray="327" :stroke-dashoffset="327 - 327 * rate"
              style="transition: stroke-dashoffset 1s cubic-bezier(.22,1,.36,1); filter: drop-shadow(0 0 10px rgba(56,189,248,.55));" />
          </svg>
          <div class="absolute inset-0 flex flex-col items-center justify-center">
            <span class="text-[42px] leading-none font-black tracking-tight text-white">{{ Math.round(rate * 100) }}<span class="text-[20px] text-sky-300">%</span></span>
            <span class="text-[12px] font-semibold text-slate-300 mt-1.5">今日完成率</span>
            <span class="text-[11px] text-slate-400">{{ stats.success }} 成功 · {{ stats.failed }} 异常</span>
          </div>
        </div>

        <div class="flex-1 min-w-[260px]">
          <p class="text-[12px] font-bold tracking-[.2em] text-sky-300">TODAY · {{ todayLabel }}</p>
          <h3 class="mt-1.5 text-[26px] sm:text-[32px] leading-tight font-black tracking-tight text-white">
            {{ stats.failed ? `今天有 ${stats.failed} 个任务异常` : pending.length ? '今天一切正常，静候调度' : '今日任务全部完成 🎉' }}
          </h3>
          <div class="mt-5 grid grid-cols-3 gap-3">
            <div class="rounded-2xl bg-black/25 border border-emerald-400/25 px-4 py-3.5">
              <p class="text-[30px] leading-none font-black text-emerald-300">{{ stats.success }}</p>
              <p class="text-[12px] font-semibold text-slate-300 mt-1.5">✓ 今日成功</p>
            </div>
            <button class="rounded-2xl bg-black/25 border px-4 py-3.5 text-left transition hover:brightness-125"
              :class="stats.failed ? 'border-rose-400/50' : 'border-white/10'" @click="goLogs(bjToday())">
              <p class="text-[30px] leading-none font-black" :class="stats.failed ? 'text-rose-300' : 'text-slate-200'">{{ stats.failed }}</p>
              <p class="text-[12px] font-semibold text-slate-300 mt-1.5">✗ 今日异常{{ stats.failed ? ' →' : '' }}</p>
            </button>
            <div class="rounded-2xl bg-black/25 border border-sky-400/25 px-4 py-3.5">
              <p class="text-[30px] leading-none font-black text-sky-300">{{ pending.length }}</p>
              <p class="text-[12px] font-semibold text-slate-300 mt-1.5">◷ 待执行</p>
            </div>
          </div>
          <div class="mt-4 flex flex-wrap items-center gap-2">
            <span class="text-[12px] font-semibold text-slate-300 mr-1">账号</span>
            <button v-for="a in store.accounts" :key="a.id" title="去 TG 账号管理"
              class="badge !py-1.5 !px-3 cursor-pointer hover:brightness-125 transition" @click="store.tab = 'accounts'"
              :class="a.authStatus === 'authenticated' ? 'bg-emerald-400/10 text-emerald-300 border-emerald-400/35' : 'bg-rose-400/10 text-rose-300 border-rose-400/40'">
              <span class="w-2 h-2 rounded-full" :class="a.authStatus === 'authenticated' ? 'bg-emerald-400 pulse-dot' : 'bg-rose-400'"></span>
              {{ a.name }} · {{ a.authStatus === 'authenticated' ? '在线' : '掉线' }}
            </button>
            <span v-if="!store.accounts.length" class="text-[13px] text-slate-400">暂无账号</span>
          </div>
        </div>
      </div>

      <div v-if="stats.recovered?.length" class="relative mt-6 space-y-2">
        <button v-for="r in stats.recovered" :key="'r' + r.jobId"
          class="w-full text-left px-4 py-3 rounded-2xl bg-emerald-500/[.10] border border-emerald-400/30 text-[13px] font-medium text-emerald-200 hover:bg-emerald-500/20 transition"
          @click="goLogs(bjToday())">
          ♻️ <b>{{ r.jobName }}</b> · 曾失败后已恢复成功（{{ fmtTime(r.okAt) }}）→
        </button>
      </div>
      <div v-if="stats.failedJobs.length" class="relative mt-6 space-y-2">
        <button v-for="l in stats.failedJobs.slice(0, 5)" :key="l.id"
          class="w-full text-left px-4 py-3.5 min-h-[48px] rounded-2xl bg-rose-500/[.13] border border-rose-400/40 text-[13px] font-medium text-rose-200 hover:bg-rose-500/20 transition"
          @click="goLogs(bjToday())">
          ⚠️ <b>{{ l.jobName }}</b> · {{ fmtTime(l.ranAt) }} · {{ translateLogText(l.message) || '执行失败' }} →
        </button>
      </div>
    </section>

    <!-- 保号健康汇总 -->
    <section v-if="embyJobs.length" class="card p-5 sm:p-6">
      <div class="flex flex-wrap items-end justify-between gap-2">
        <h3 class="text-[17px] font-black tracking-tight text-white">🎬 保号健康</h3>
        <p class="text-[12px] text-slate-400">共 {{ embyJobs.length }} 个 Emby 保活，点数字看对应任务</p>
      </div>
      <div class="mt-4 grid grid-cols-4 gap-3">
        <button v-for="h in healthSummary" :key="h.key" class="rounded-2xl bg-black/25 border px-3 py-3.5 text-left transition hover:brightness-125" :class="h.border" @click="goJobsPreset('embywatch', h.key)">
          <p class="text-[26px] leading-none font-black" :class="h.cls">{{ h.count }}</p>
          <p class="text-[12px] font-semibold text-slate-300 mt-1.5">{{ h.label }} →</p>
        </button>
      </div>
    </section>

    <!-- 签到日历热力图 -->
    <section class="card p-5 sm:p-6">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 class="text-[17px] font-black tracking-tight text-white">📅 近 30 天签到日历</h3>
          <p class="text-[12px] text-slate-400 mt-1">绿 = 当天有成功 · 红 = 有失败 · 灰 = 未运行，点格子看当天日志</p>
        </div>
        <div class="flex gap-5 text-right">
          <div>
            <p class="text-[26px] leading-none font-black text-amber-300">🔥 {{ streak }}<span class="text-[13px] text-slate-400 font-semibold"> 天</span></p>
            <p class="text-[11px] text-slate-400 mt-1">连续成功</p>
          </div>
          <div>
            <p class="text-[26px] leading-none font-black text-emerald-300">{{ successRate }}<span class="text-[13px] text-slate-400 font-semibold">%</span></p>
            <p class="text-[11px] text-slate-400 mt-1">30 天成功率</p>
          </div>
        </div>
      </div>
      <div class="mt-5 grid grid-cols-6 sm:grid-cols-10 gap-2">
        <button v-for="d in heatDays" :key="d.date"
          class="aspect-square rounded-xl border flex flex-col items-center justify-center gap-0.5 transition hover:scale-[1.06] active:scale-95"
          :class="heatCls(d)" :title="`${d.date} 成功 ${d.success} · 失败 ${d.failed}`"
          @click="goLogs(d.date)">
          <span class="text-[14px] font-black leading-none">{{ d.day }}</span>
          <span class="text-[9px] font-semibold leading-none opacity-80">{{ d.total ? `${d.success}/${d.total}` : '—' }}</span>
        </button>
      </div>
      <p v-if="heatError" class="mt-3 text-[12px] text-amber-300">日历数据加载失败，已用最近日志估算。</p>
    </section>

    <!-- 概览小卡 -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4">
      <div class="card p-5">
        <p class="text-[12px] font-semibold text-slate-400">🗂️ 总调度项</p>
        <p class="text-[28px] font-black text-white mt-1.5">{{ store.jobs.length }} <span class="text-[13px] font-semibold text-slate-400">项 · {{ serviceCount }} 个服务</span></p>
      </div>
      <button class="card p-5 text-left hover:border-sky-400/35 transition" title="去 TG 账号管理" @click="store.tab = 'accounts'">
        <p class="text-[12px] font-semibold text-slate-400">👤 Telegram 账号 →</p>
        <p class="text-[28px] font-black text-white mt-1.5">{{ onlineCount }}<span class="text-[13px] font-semibold text-slate-400"> / {{ store.accounts.length }} 在线</span></p>
      </button>
      <div class="card p-5">
        <p class="text-[12px] font-semibold text-slate-400">◷ 下一次调度</p>
        <p class="text-[20px] font-black text-sky-300 mt-2">{{ pending.length ? fmtTime(pending[0].nextRun) : '—' }}</p>
        <p class="text-[12px] text-slate-400 truncate">{{ pending.length ? pending[0].jobName : '暂无待执行' }}</p>
      </div>
      <div class="card p-5">
        <p class="text-[12px] font-semibold text-slate-400">🌐 节点出口</p>
        <p class="text-[20px] font-black text-emerald-300 mt-2 truncate">{{ exitName }}</p>
        <p class="text-[12px] text-slate-400">管理员在线 · 调度就绪</p>
      </div>
    </div>

    <!-- 待执行时间线 -->
    <section class="card p-5 sm:p-6">
      <h3 class="text-[17px] font-black tracking-tight text-white">⏰ 待执行时间线</h3>
      <p class="text-[12px] text-slate-400 mt-1">按计划时间排序，窗口内随机触发</p>
      <div v-if="!pending.length" class="py-10 text-center text-[14px] text-slate-400">暂无待执行任务</div>
      <div v-else class="mt-5 relative">
        <div class="absolute left-[7px] top-2 bottom-2 w-px bg-gradient-to-b from-sky-400/60 via-indigo-400/30 to-transparent"></div>
        <div v-for="s in pending" :key="s.jobId" class="relative pl-8 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="absolute left-0 top-1/2 -translate-y-1/2 w-[15px] h-[15px] rounded-full border-[3px] border-sky-400 bg-[#0b1322]"></span>
          <span class="badge" :class="JOB_TYPES[s.jobType]?.cls">{{ JOB_TYPES[s.jobType]?.emoji }} {{ JOB_TYPES[s.jobType]?.label }}</span>
          <span class="text-[14px] font-bold text-slate-100 flex-1 min-w-[140px] truncate">{{ s.jobName }}</span>
          <span class="font-mono text-[12px] text-slate-400">{{ windowOf(s.jobId) }}</span>
          <span class="text-[13px] font-black text-emerald-300">{{ fmtTime(s.nextRun) }}</span>
        </div>
      </div>
    </section>

    <details class="card p-5">
      <summary class="font-bold text-slate-100 cursor-pointer min-h-[40px] flex items-center">内存运行监视（点击展开）</summary>
      <div v-if="memory" class="grid grid-cols-2 xl:grid-cols-4 gap-3 mt-3 text-center">
        <div class="rounded-2xl bg-white/[.04] border border-white/[.07] py-3"><p class="text-lg font-black text-white">{{ memory.current?.rssMb ?? '—' }} MB</p><p class="text-[11px] text-slate-400">常驻内存 RSS</p></div>
        <div class="rounded-2xl bg-white/[.04] border border-white/[.07] py-3"><p class="text-lg font-black text-white">{{ memory.peak?.rssMb ?? '—' }} MB</p><p class="text-[11px] text-slate-400">本次启动峰值</p></div>
        <div class="rounded-2xl bg-white/[.04] border border-white/[.07] py-3"><p class="text-lg font-black text-white">{{ memory.current?.heapUsedMb ?? '—' }} MB</p><p class="text-[11px] text-slate-400">JS 堆已用</p></div>
        <div class="rounded-2xl bg-white/[.04] border border-white/[.07] py-3"><p class="text-lg font-black text-white">{{ memory.current?.externalMb ?? '—' }} MB</p><p class="text-[11px] text-slate-400">外部内存</p></div>
      </div>
      <button class="btn-ghost mt-3" @click="loadMemory">刷新内存</button>
    </details>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { store, todayStats, fmtTime, fmtWindow, proxies, JOB_TYPES, goLogs, bjToday, embyHealth, goJobsPreset } from '../store.js'
import { get } from '../api.js'
import { translateLogText } from '../logText.js'

const daily = ref(null)
const stats = computed(() => daily.value?.today ?? todayStats())
const pending = computed(() => [...store.status].sort((a, b) => new Date(a.nextRun) - new Date(b.nextRun)))
const serviceCount = computed(() => new Set(store.jobs.map(j => j.botUsername || j.name)).size)
const onlineCount = computed(() => store.accounts.filter(a => a.authStatus === 'authenticated').length)
const rate = computed(() => {
  const total = stats.value.success + stats.value.failed
  return total ? stats.value.success / total : 1
})
const embyJobs = computed(() => store.jobs.filter(j => j.jobType === 'embywatch'))
const healthSummary = computed(() => {
  const cnt = (lv) => embyJobs.value.filter(j => embyHealth(j, store.status.find(x => x.jobId === j.id)?.nextRun).level === lv).length
  return [
    { key: 'ok', label: '🟢 正常', count: cnt('ok'), cls: 'text-emerald-300', border: 'border-emerald-400/25' },
    { key: 'soon', label: '🟡 临近到期', count: cnt('soon'), cls: 'text-amber-300', border: 'border-amber-400/35' },
    { key: 'overdue', label: '🔴 已超期', count: cnt('overdue'), cls: 'text-rose-300', border: 'border-rose-400/40' },
    { key: 'paused', label: '⏸ 已暂停', count: cnt('paused'), cls: 'text-slate-300', border: 'border-white/10' }
  ]
})
const exitName = computed(() => proxies()[0]?.name || '直连出口')
const todayLabel = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'short' })
const memory = ref(null)
const heatError = ref(false)

function bjDateKey(d) {
  return new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
}
const heatDays = computed(() => {
  const map = new Map()
  if (daily.value?.days) {
    for (const d of daily.value.days) map.set(d.date, d)
  } else {
    for (const l of store.logs) {
      const k = bjDateKey(l.ranAt)
      const cur = map.get(k) || { date: k, success: 0, failed: 0, running: 0, total: 0 }
      if (l.status === 'success') cur.success++
      else if (l.status === 'failed') cur.failed++
      else if (l.status === 'running') cur.running++
      cur.total = cur.success + cur.failed
      map.set(k, cur)
    }
  }
  const out = []
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const cur = map.get(key) || { date: key, success: 0, failed: 0, running: 0, total: 0 }
    out.push({ ...cur, day: d.getDate(), isToday: i === 0 })
  }
  return out
})
const streak = computed(() => {
  let n = 0
  const days = heatDays.value
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i]
    if (i === days.length - 1 && d.success === 0) continue // 今天还没成功不算断
    if (d.success > 0) n++
    else break
  }
  return n
})
const successRate = computed(() => {
  const s = heatDays.value.reduce((a, d) => a + d.success, 0)
  const f = heatDays.value.reduce((a, d) => a + d.failed, 0)
  return s + f ? Math.round(s / (s + f) * 100) : 100
})
function heatCls(d) {
  const ring = d.isToday ? ' ring-2 ring-sky-300 ring-offset-2 ring-offset-[#0b1322]' : ''
  if (d.failed > 0 && d.success === 0) return 'bg-rose-500/25 border-rose-400/50 text-rose-200' + ring
  if (d.failed > 0) return 'bg-amber-400/20 border-amber-300/45 text-amber-200' + ring
  if (d.success > 0) return 'bg-emerald-400/[.22] border-emerald-300/45 text-emerald-200' + ring
  return 'bg-white/[.035] border-white/[.07] text-slate-500' + ring
}
function windowOf(jobId) {
  const j = store.jobs.find(x => x.id === jobId)
  return j ? fmtWindow(j) : ''
}
async function loadMemory() {
  try { memory.value = await get('/status/memory') } catch { memory.value = null }
}
async function loadDaily() {
  try { daily.value = await get('/logs/daily?days=30'); heatError.value = false }
  catch { heatError.value = true }
}
watch(() => store.logs, () => { loadDaily() })
onMounted(() => { loadMemory(); loadDaily() })
</script>
