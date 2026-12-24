<template>
  <div class="space-y-4">
    <div v-if="store.logDate" class="card p-3.5 flex flex-wrap items-center gap-3 !border-sky-400/40 bg-sky-500/[.08]">
      <span class="text-[14px] font-black text-sky-200">📅 正在看 {{ dateLabel }} 的日志</span>
      <span class="text-[12px] text-slate-400">共 {{ dayLogs.length }} 条（北京时间当天）</span>
      <button class="btn-ghost !min-h-[38px] ml-auto" @click="clearDate">✕ 清除日期，看全部日志</button>
    </div>
    <div class="card p-3 flex flex-wrap items-center gap-2">
      <div class="relative flex-1 min-w-[180px]">
        <span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">🔍</span>
        <input v-model="search" class="input !pl-9" placeholder="搜索任务名 / 消息..." />
      </div>
      <select v-model="jobFilter" class="input !w-auto">
        <option value="">全部任务日志</option>
        <option v-for="j in store.jobs" :key="j.id" :value="j.id">{{ j.name }}</option>
      </select>
      <select v-model="statusFilter" class="input !w-auto">
        <option value="">所有状态</option>
        <option value="success">仅成功</option>
        <option value="failed">仅失败</option>
        <option value="running">执行中</option>
      </select>
      <button class="btn-ghost" :disabled="refreshing" @click="refresh">
        <span v-if="refreshing" class="spin">⟳</span> 刷新日志
      </button>
    </div>

    <div class="flex gap-2 text-[12px] font-semibold">
      <span class="badge bg-emerald-400/10 text-emerald-300 border-emerald-400/40">✓ 成功 {{ filtered.filter(l => l.status === 'success').length }}</span>
      <span class="badge bg-rose-400/10 text-rose-300 border-rose-400/45">✗ 失败 {{ filtered.filter(l => l.status === 'failed').length }}</span>
      <span class="badge bg-sky-400/10 text-sky-300 border-sky-400/40">⟳ 执行中 {{ filtered.filter(l => l.status === 'running').length }}</span>
    </div>

    <section class="card p-5 sm:p-6">
      <div v-if="!filtered.length" class="py-12 text-center">
        <p class="text-4xl">📄</p>
        <p class="text-slate-400 text-[14px] mt-3">{{ store.logDate ? `${dateLabel} 没有日志记录` : '暂无日志' }}</p>
      </div>
      <div v-else class="relative">
        <div class="absolute left-[7px] top-2 bottom-2 w-px bg-gradient-to-b from-sky-400/50 via-white/10 to-transparent"></div>
        <div v-for="l in filtered" :key="l.id" class="relative pl-9 pb-4 last:pb-0">
          <span class="absolute left-0 top-4 w-[15px] h-[15px] rounded-full border-[3px] bg-[#0b1322]" :class="dotCls(l.status)"></span>
          <div class="rounded-2xl border p-4 transition hover:border-sky-400/35"
            :class="l.status === 'failed' ? 'border-rose-400/30 bg-rose-500/[.06]' : 'border-white/[.08] bg-black/25'">
            <div class="flex flex-wrap items-center gap-2">
              <span class="badge" :class="statusCls(l.status)">{{ l.status === 'success' ? '✓' : l.status === 'failed' ? '✗' : '⟳' }} {{ statusText(l.status) }}</span>
              <span class="font-black text-[15px] text-white">{{ l.jobName }}</span>
              <span class="text-[11px] text-slate-500">#{{ l.jobId }}</span>
              <span class="ml-auto font-mono text-[12px] text-slate-400">{{ fmtTime(l.ranAt) }}</span>
            </div>
            <p class="text-[13px] leading-relaxed mt-2 break-words" :class="l.status === 'failed' ? 'text-rose-200' : 'text-slate-300'">{{ logTextParts(l.message).zh || '—' }}</p>
            <p v-if="logTextParts(l.message).original" class="text-[11px] text-slate-500 mt-1 break-words">原文：{{ logTextParts(l.message).original }}</p>
            <button class="btn-ghost !min-h-[38px] mt-3" @click="openDetail(l)">查看明细 →</button>
          </div>
        </div>
      </div>
    </section>

    <Modal :open="!!detail" wide :title="detail ? `执行追踪明细 #${detail.id}` : ''" @close="detail = null">
      <div v-if="detail" class="space-y-4">
        <p class="text-[16px] font-black" :class="detail.status === 'success' ? 'text-emerald-300' : detail.status === 'failed' ? 'text-rose-300' : 'text-sky-300'">
          {{ detail.status === 'success' ? '执行成功 ✓' : detail.status === 'failed' ? '执行失败 ✗' : '执行中…' }}
        </p>
        <div>
          <p class="text-[13px] text-slate-300 break-words">{{ logTextParts(detail.message).zh || '—' }}</p>
          <p v-if="logTextParts(detail.message).original" class="text-[11px] text-slate-500 mt-1 break-words">原文：{{ logTextParts(detail.message).original }}</p>
        </div>
        <div>
          <h4 class="label">步骤链跟踪</h4>
          <div v-if="steps.length" class="space-y-2">
            <div v-for="(s, i) in steps" :key="i" class="px-4 py-3 rounded-2xl bg-white/[.04] border border-white/[.08] text-[13px] text-slate-200 break-words">
              <p>{{ stepText(s) }}</p>
              <p v-if="stepOriginal(s)" class="text-[11px] text-slate-500 mt-1 break-words">原文：{{ stepOriginal(s) }}</p>
            </div>
          </div>
          <p v-else class="text-[13px] text-slate-500">无步骤明细</p>
        </div>
      </div>
      <template #footer><button class="btn-primary" @click="detail = null">关闭</button></template>
    </Modal>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { store, loadLogs, toastError, fmtTime, bjToday } from '../store.js'
import { get } from '../api.js'
import { logTextParts, translateLogText } from '../logText.js'
import Modal from '../components/Modal.vue'

const search = ref('')
const jobFilter = ref('')
const statusFilter = ref('')
const refreshing = ref(false)
const detail = ref(null)

const dayLogs = ref([])
const dateLabel = computed(() => {
  if (!store.logDate) return ''
  const [y, m, d] = store.logDate.split('-').map(Number)
  const label = `${m}月${d}日`
  return store.logDate === bjToday() ? `今天（${label}）` : `${y}年${label}`
})
const sourceLogs = computed(() => store.logDate ? dayLogs.value : store.logs)
async function loadDayLogs() {
  if (!store.logDate) { dayLogs.value = []; return }
  refreshing.value = true
  try {
    const r = await get(`/logs?date=${store.logDate}&limit=200`)
    dayLogs.value = Array.isArray(r) ? r : (r.items || [])
  } catch (e) { toastError(e, '加载当天日志失败'); dayLogs.value = [] }
  finally { refreshing.value = false }
}
function clearDate() { store.logDate = '' }
watch(() => store.logDate, loadDayLogs)
onMounted(loadDayLogs)

const filtered = computed(() => sourceLogs.value.filter(l => {
  if (jobFilter.value && l.jobId !== Number(jobFilter.value)) return false
  if (statusFilter.value && l.status !== statusFilter.value) return false
  const q = search.value.trim().toLowerCase()
  return !q || (l.jobName || '').toLowerCase().includes(q) || (l.message || '').toLowerCase().includes(q) || translateLogText(l.message).toLowerCase().includes(q)
}))
const steps = computed(() => {
  const d = detail.value?.detail
  if (Array.isArray(d)) return d
  if (d && Array.isArray(d.steps)) return d.steps
  return d ? [d] : []
})
function statusText(s) { return { success: '成功', failed: '失败', running: '执行中' }[s] || s }
function statusCls(s) {
  return s === 'success' ? 'bg-emerald-400/10 text-emerald-300 border-emerald-400/40'
    : s === 'failed' ? 'bg-rose-400/10 text-rose-300 border-rose-400/45'
    : 'bg-sky-400/10 text-sky-300 border-sky-400/40'
}
function dotCls(s) {
  return s === 'success' ? 'border-emerald-400 shadow-[0_0_12px_rgba(52,211,153,.8)]'
    : s === 'failed' ? 'border-rose-400 shadow-[0_0_12px_rgba(251,113,133,.8)]'
    : 'border-sky-400 shadow-[0_0_12px_rgba(56,189,248,.8)]'
}
function stepRawParts(s) {
  if (typeof s === 'string') return [s]
  if (s && typeof s === 'object') {
    const parts = [s.attempt ? `第 ${s.attempt} 次尝试` : null, s.label || s.name || s.action, s.result || s.message || s.text || s.detail, s.error].filter(Boolean)
    return [...new Set(parts.map(String))]
  }
  return [String(s)]
}
function stepText(s) {
  const parts = stepRawParts(s).map(translateLogText).filter(Boolean)
  return [...new Set(parts)].join(' · ') || '—'
}
function stepOriginal(s) {
  const raw = stepRawParts(s)
  const zh = raw.map(translateLogText)
  return raw.some((r, i) => r !== zh[i]) ? raw.join(' · ') : ''
}
async function refresh() {
  refreshing.value = true
  try { if (store.logDate) await loadDayLogs(); else await loadLogs() } catch (e) { toastError(e) } finally { refreshing.value = false }
}
async function openDetail(l) {
  try { detail.value = await get(`/logs/${l.id}`) }
  catch (e) { toastError(e, '加载明细失败') }
}
</script>
