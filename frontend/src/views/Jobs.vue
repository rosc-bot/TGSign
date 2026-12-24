<template>
  <div class="space-y-4">
    <div class="card p-3 flex flex-wrap items-center gap-2">
      <div class="flex gap-1.5 overflow-x-auto">
        <button v-for="f in filters" :key="f.key" class="chip" :class="{ 'chip-active': filter === f.key }" @click="filter = f.key">
          {{ f.label }} ({{ f.count }})
        </button>
      </div>
      <div class="relative flex-1 min-w-[180px]">
        <span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">🔍</span>
        <input v-model="search" class="input !pl-9" placeholder="搜索服务名称 / Bot / 网址..." />
      </div>
      <button class="btn-ghost" @click="merged = !merged">合并卡片 ({{ merged ? '开启' : '关闭' }})</button>
      <button class="btn-ghost" @click="openTrash">🗑️ 回收站</button>
      <button class="btn-primary" @click="openCreate">+ 新建任务</button>
    </div>

    <div v-if="filter === 'embywatch'" class="flex gap-1.5 overflow-x-auto">
      <button v-for="h in healthFilters" :key="h.key" class="chip" :class="{ 'chip-active': healthFilter === h.key }" @click="healthFilter = h.key">
        {{ h.label }} ({{ h.count }})
      </button>
    </div>

    <div v-if="selected.size" class="card p-3 flex flex-wrap items-center gap-2 !border-sky-400/40">
      <span class="text-[13px] font-bold text-sky-200">已选 {{ selected.size }} 项</span>
      <button class="btn-ghost" @click="batchEnabled(true)">启用</button>
      <button class="btn-ghost" @click="batchEnabled(false)">暂停</button>
      <button class="btn-ghost" @click="windowModal = true">修改窗口</button>
      <button class="btn-ghost" @click="batchRun">依次运行</button>
      <button class="btn-ghost !text-rose-300" @click="batchDelete">批量删除</button>
      <button class="btn-ghost" @click="selected.clear()">取消选择</button>
    </div>

    <div v-if="!groups.length" class="card p-12 text-center">
      <p class="text-4xl">🗂️</p>
      <p class="text-slate-400 text-[14px] mt-3">暂无任务，点击「新建任务」创建第一个。</p>
    </div>

    <div class="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
      <article v-for="g in groups" :key="g.key" class="card overflow-hidden flex flex-col hover:border-sky-400/35 transition">
        <div class="h-1.5 bg-gradient-to-r" :class="jobState(g.jobs[0]).bar"></div>
        <div class="p-5 flex flex-col flex-1">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h3 class="text-[17px] font-black tracking-tight text-white truncate">{{ g.name }}</h3>
              <p class="font-mono text-[12px] text-sky-300/80 truncate mt-0.5">{{ g.bot }}</p>
            </div>
            <span class="badge shrink-0" :class="g.badgeCls">{{ g.badge }}</span>
          </div>

          <div class="mt-4 space-y-3 flex-1">
            <div v-for="job in g.jobs" :key="job.id" class="relative rounded-2xl border border-white/[.08] bg-black/25 p-3.5 overflow-hidden">
              <div class="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b" :class="jobState(job).bar"></div>
              <div class="flex items-center gap-2 flex-wrap">
                <input type="checkbox" class="w-4 h-4 accent-sky-500" :checked="selected.has(job.id)" @change="toggleSelect(job.id)" />
                <span class="badge" :class="JOB_TYPES[job.jobType]?.cls">{{ JOB_TYPES[job.jobType]?.emoji }} {{ JOB_TYPES[job.jobType]?.label }}</span>
                <span class="badge" :class="jobState(job).cls">
                  <span v-if="isRunning(job)" class="spin inline-block">⟳</span>{{ jobState(job).text }}
                </span>
              </div>
              <p class="text-[13px] font-semibold text-slate-200 mt-2 truncate">{{ summary(job) }}</p>
              <div class="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px]">
                <p v-if="job.jobType !== 'embywatch'" class="text-slate-400">账号<br><span class="text-slate-200 font-semibold">{{ accountName(job) || '—' }}</span></p>
                <p v-else class="text-slate-400">上次成功<br><span class="font-semibold" :class="healthCls(job)">{{ health(job).daysSince === null ? '从未成功' : health(job).daysSince + ' 天前' }}</span></p>
                <p class="text-slate-400">时间窗口<br><span class="font-mono text-slate-200 font-semibold">{{ fmtWindow(job) }}</span>
                  <span v-if="job.runEveryDays > 1 || job.runEveryDaysMax" class="badge bg-purple-400/10 text-purple-300 border-purple-300/35 ml-1">每 {{ job.runEveryDays }}{{ job.runEveryDaysMax ? '-' + job.runEveryDaysMax : '' }} 天</span></p>
                <p class="text-slate-400">上次运行<br><span class="text-slate-200 font-semibold">{{ lastRun(job) }}</span></p>
                <p class="text-slate-400">下次运行<br><span class="font-bold" :class="nextRun(job) ? 'text-emerald-300' : 'text-slate-500'">{{ nextRun(job) ? fmtTime(nextRun(job)) + (job.jobType === 'embywatch' && health(job).daysToNext !== null ? `（${health(job).daysToNext} 天后）` : '') : '—' }}</span></p>
              </div>
              <div v-if="job.jobType === 'embywatch'" class="mt-2.5">
                <div class="flex justify-between text-[11px] font-semibold">
                  <span :class="healthCls(job)">保号{{ health(job).label }}</span>
                  <span class="text-slate-400">周期 {{ health(job).cycleMin }}{{ health(job).cycleMax > health(job).cycleMin ? '-' + health(job).cycleMax : '' }} 天</span>
                </div>
                <div class="mt-1 h-2 rounded-full bg-white/[.07] overflow-hidden">
                  <div class="h-full rounded-full transition-all" :class="healthBarCls(job)" :style="{ width: health(job).pct + '%' }"></div>
                </div>
              </div>
              <p v-if="lastLog(job)?.message" class="mt-2 text-[12px] leading-relaxed line-clamp-2"
                :class="lastLog(job).status === 'failed' ? 'text-rose-300' : (lastLog(job).status === 'running' ? 'text-sky-300' : 'text-slate-400')">{{ translateLogText(lastLog(job).message) }}</p>
              <div class="mt-3 pt-3 border-t border-white/[.07] flex items-center gap-1.5">
                <Toggle :model-value="!!job.enabled" @update:model-value="toggleEnabled(job, $event)" />
                <span class="text-[12px] font-semibold mr-auto" :class="job.enabled ? 'text-emerald-300' : 'text-slate-500'">{{ job.enabled ? '已启用' : '已暂停' }}</span>
                <button class="icon-btn" title="单独执行" :disabled="isRunning(job)" @click="runJob(job)">
                  <span v-if="isRunning(job)" class="spin">⟳</span><span v-else>▶</span>
                </button>
                <button class="icon-btn" title="单独编辑" @click="openEdit(job)">✏️</button>
                <button class="icon-btn" title="一键复制" @click="cloneJob(job)">⧉</button>
                <button class="icon-btn !text-rose-400" title="单独删除" @click="deleteJob(job)">🗑</button>
              </div>
            </div>
          </div>

          <div class="mt-4 pt-3.5 border-t border-white/[.08] flex items-center gap-2">
            <span class="text-[12px] text-slate-400 flex-1">包含 {{ g.jobs.length }} 个子调度</span>
            <button class="btn-ghost !text-sky-300" :disabled="g.jobs.some(isRunning)" @click="runGroup(g)">▶ 同时执行</button>
            <button class="icon-btn !text-rose-400" title="删除该服务及其所有子任务（移入回收站）" @click="deleteGroup(g)">🗑</button>
          </div>
        </div>
      </article>
    </div>

    <Modal :open="formOpen" wide :title="editing ? `编辑任务 #${editing.id}` : '新建任务'"
      subtitle="配置自动化指令、按钮选择规则、AI 视觉审核与调度参数" @close="formOpen = false">
      <JobForm v-if="formOpen" ref="jobForm" :initial="editing" />
      <template #footer>
        <button v-if="editing" class="btn-ghost mr-auto" @click="saveAsTemplate">另存为模板</button>
        <button class="btn-ghost" @click="formOpen = false">取消</button>
        <button class="btn-primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存任务' }}</button>
      </template>
    </Modal>

    <Modal :open="trashOpen" title="回收站" subtitle="删除的任务保留 7 天，可恢复；到期自动彻底删除" @close="trashOpen = false">
      <div v-if="!trashJobs.length" class="text-center py-8 text-slate-400 text-[14px]">回收站是空的</div>
      <div v-else class="space-y-2">
        <div v-for="job in trashJobs" :key="job.id" class="flex items-center gap-2 rounded-xl border border-white/[.08] bg-black/25 p-3">
          <div class="flex-1 min-w-0">
            <p class="text-[14px] font-semibold text-slate-200 truncate">{{ job.name }} <span class="text-slate-500">#{{ job.id }}</span></p>
            <p class="text-[12px] text-slate-400">删除于 {{ fmtTime(job.deletedAt) }} · {{ fmtTime(job.purgeAt) }} 彻底删除</p>
          </div>
          <button class="btn-ghost !text-emerald-300" @click="restoreJob(job)">恢复</button>
          <button class="btn-ghost !text-rose-300" @click="purgeJob(job)">彻底删除</button>
        </div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="trashOpen = false">关闭</button>
      </template>
    </Modal>

    <Modal :open="windowModal" title="批量修改时间窗口" @close="windowModal = false">
      <div class="grid grid-cols-2 gap-4">
        <div><label class="label">窗口起 HHMM</label><input v-model.number="batchWindow.start" type="number" min="0" max="2359" class="input font-mono" /></div>
        <div><label class="label">窗口止 HHMM</label><input v-model.number="batchWindow.end" type="number" min="1" max="2400" class="input font-mono" /></div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="windowModal = false">取消</button>
        <button class="btn-primary" @click="applyBatchWindow">应用修改</button>
      </template>
    </Modal>
  </div>
</template>

<script setup>
import { ref, computed, reactive, watch } from 'vue'
import { store, toast, toastError, confirmDialog, loadJobs, loadLogs, loadStatus, loadTemplates, parseConfig, fmtTime, fmtWindow, JOB_TYPES, embyHealth, isValidWindow } from '../store.js'
import { get, post, put, del } from '../api.js'
import { translateLogText } from '../logText.js'
import Modal from '../components/Modal.vue'
import Toggle from '../components/Toggle.vue'
import JobForm from '../components/JobForm.vue'

const filter = ref(store.jobPreset?.type || 'all')
const healthFilter = ref(store.jobPreset?.health || 'all')
watch(() => store.jobPreset, (v) => { if (v) { filter.value = v.type; healthFilter.value = v.health } })
const search = ref('')
const merged = ref(true)
const selected = reactive(new Set())
const formOpen = ref(false)
const editing = ref(null)
const saving = ref(false)
const jobForm = ref(null)
const windowModal = ref(false)
const trashOpen = ref(false)
const trashJobs = ref([])
const batchWindow = reactive({ start: 1000, end: 2200 })

const filters = computed(() => [
  { key: 'all', label: '全部服务', count: store.jobs.length },
  { key: 'checkin', label: '⚡ TG 自动签到', count: store.jobs.filter(j => j.jobType === 'checkin').length },
  { key: 'embywatch', label: '🎬 Emby 观影保活', count: store.jobs.filter(j => j.jobType === 'embywatch').length },
  { key: 'custom', label: '🛠️ 自定义/抢注', count: store.jobs.filter(j => ['custom', 'autoreg'].includes(j.jobType)).length }
])

const healthFilters = computed(() => {
  const emby = store.jobs.filter(j => j.jobType === 'embywatch')
  const cnt = (lv) => emby.filter(j => embyHealth(j, nextRun(j)).level === lv).length
  return [
    { key: 'all', label: '全部保号', count: emby.length },
    { key: 'ok', label: '🟢 正常', count: cnt('ok') },
    { key: 'soon', label: '🟡 临近到期', count: cnt('soon') },
    { key: 'overdue', label: '🔴 已超期', count: cnt('overdue') },
    { key: 'paused', label: '⏸ 已暂停', count: cnt('paused') }
  ]
})

const groups = computed(() => {
  let jobs = store.jobs.filter(j => {
    if (filter.value === 'custom' && !['custom', 'autoreg'].includes(j.jobType)) return false
    if (!['all', 'custom'].includes(filter.value) && j.jobType !== filter.value) return false
    if (filter.value === 'embywatch' && healthFilter.value !== 'all' && embyHealth(j, nextRun(j)).level !== healthFilter.value) return false
    const q = search.value.trim().toLowerCase()
    return !q || j.name.toLowerCase().includes(q) || (j.botUsername || '').toLowerCase().includes(q)
  })
  const map = new Map()
  for (const j of jobs) {
    const key = merged.value ? (j.botUsername || j.name) : `job-${j.id}`
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(j)
  }
  return [...map.entries()].map(([key, js]) => {
    const types = [...new Set(js.map(j => j.jobType))]
    const badge = js.length > 1 && types.length > 1 ? '双任务合并'
      : JOB_TYPES[js[0].jobType]?.label || js[0].jobType
    return {
      key, jobs: js,
      name: js[0].name.replace(/\s*[-·].*$/, '') || js[0].name,
      bot: js[0].botUsername || '',
      badge,
      badgeCls: types.length > 1 ? 'bg-cyan-50 text-cyan-700 border-cyan-200' : JOB_TYPES[js[0].jobType]?.cls
    }
  })
})

function summary(job) {
  const c = parseConfig(job)
  if (job.jobType === 'checkin') return `按钮:「${(job.checkinButton || '签到').replace(/[{}]/g, '')}」`
  if (job.jobType === 'embywatch') return `播放 ${c.playDuration ?? 120}秒 · 账号: ${c.username || c.accounts?.[0]?.username || '—'}${c.proxyId ? ' [已挂代理]' : ''}`
  if (job.jobType === 'autoreg') return `监听: ${c.groupId || '—'}`
  return `动作流: ${c.actions?.[0]?.content || job.startCommand || '/start'}`
}
function lastRun(job) {
  if (job.lastLogAt) return fmtTime(job.lastLogAt)
  const log = store.logs.find(l => l.jobId === job.id)
  if (log) return fmtTime(log.ranAt)
  return job.lastSuccessAt ? fmtTime(job.lastSuccessAt) : '从未执行'
}
function nextRun(job) { return store.status.find(s => s.jobId === job.id)?.nextRun }
function isRunning(job) {
  return !!store.runningJobs[job.id] || job.lastLogStatus === 'running' || store.logs.some(l => l.jobId === job.id && l.status === 'running')
}


function lastLog(job) {
  if (job.lastLogStatus) return { status: job.lastLogStatus, ranAt: job.lastLogAt, message: job.lastLogMessage }
  return store.logs.find(l => l.jobId === job.id)
}
function health(job) { return embyHealth(job, nextRun(job)) }
function healthCls(job) {
  return { ok: 'text-emerald-300', soon: 'text-amber-300', overdue: 'text-rose-300', paused: 'text-slate-400' }[health(job).level]
}
function healthBarCls(job) {
  return { ok: 'bg-emerald-400', soon: 'bg-amber-400', overdue: 'bg-rose-500', paused: 'bg-slate-500' }[health(job).level]
}
function jobState(job) {
  if (isRunning(job)) return { bar: 'from-sky-400 to-indigo-500', text: '执行中', cls: 'bg-sky-400/10 text-sky-300 border-sky-400/40' }
  if (!job.enabled) return { bar: 'from-slate-500 to-slate-600', text: '已暂停', cls: 'bg-white/[.06] text-slate-400 border-white/10' }
  const l = lastLog(job)
  if (l?.status === 'failed') return { bar: 'from-rose-400 to-rose-600', text: '上次失败', cls: 'bg-rose-400/10 text-rose-300 border-rose-400/40' }
  if (l?.status === 'success' || (!l && job.lastSuccessAt)) return { bar: 'from-emerald-400 to-teal-500', text: '上次成功', cls: 'bg-emerald-400/10 text-emerald-300 border-emerald-400/40' }
  return { bar: 'from-amber-300 to-amber-500', text: '待首次运行', cls: 'bg-amber-400/10 text-amber-300 border-amber-300/40' }
}
function accountName(job) { return store.accounts.find(a => a.id === job.accountId)?.name || '' }

async function runJob(job, silent = false) {
  if (isRunning(job)) return
  store.runningJobs[job.id] = true
  try {
    await post(`/jobs/${job.id}/run`)
    if (!silent) toast(`「${job.name}」已触发执行`)
    pollJob(job)
  } catch (e) {
    delete store.runningJobs[job.id]
    if (!silent) toastError(e, '触发失败')
    throw e
  }
}
async function pollJob(job) {
  for (let i = 0; i < 90; i++) {
    await new Promise(r => setTimeout(r, 4000))
    try {
      await loadLogs()
      const log = store.logs.find(l => l.jobId === job.id)
      if (log && log.status !== 'running') {
        toast(log.status === 'success' ? `「${job.name}」执行成功` : `「${job.name}」执行失败：${translateLogText(log.message) || ''}`,
          log.status === 'success' ? 'success' : 'error')
        break
      }
    } catch { break }
  }
  delete store.runningJobs[job.id]
  loadJobs().catch(() => {}); loadStatus().catch(() => {})
}
async function runGroup(g) {
  for (const j of g.jobs) runJob(j, true).catch(() => {})
  toast(`已同时触发 ${g.jobs.length} 个子任务`)
}
async function toggleEnabled(job, v) {
  try {
    await put(`/jobs/${job.id}`, { ...job, config: parseConfig(job), enabled: v ? 1 : 0 })
    job.enabled = v ? 1 : 0
    toast(v ? '任务已启用' : '任务已暂停')
    loadStatus().catch(() => {})
  } catch (e) { toastError(e) }
}
function openCreate() { editing.value = null; formOpen.value = true }
function openEdit(job) { editing.value = job; formOpen.value = true }
async function save() {
  saving.value = true
  try {
    const payload = jobForm.value.build()
    if (editing.value) { await put(`/jobs/${editing.value.id}`, payload); toast('任务已保存') }
    else { await post('/jobs', payload); toast('任务已创建') }
    formOpen.value = false
    await loadJobs(); loadStatus().catch(() => {})
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function cloneJob(job) {
  try {
    await post('/jobs', { ...job, id: undefined, cloneFromId: job.id, name: `${job.name} (副本)`, config: parseConfig(job), templateId: null })
    toast('已复制任务'); await loadJobs()
  } catch (e) { toastError(e, '复制失败') }
}
async function deleteJob(job) {
  if (!await confirmDialog({ title: '删除子任务', danger: true, confirmText: '移入回收站',
    message: `确定删除任务「${job.name}」(#${job.id})？将移入回收站保留 7 天，可恢复；同一服务的其它子任务保留。` })) return
  try { await del(`/jobs/${job.id}`); toast('已移入回收站，7 天内可恢复'); selected.delete(job.id); await loadJobs(); loadLogs().catch(() => {}) }
  catch (e) { toastError(e, '删除失败') }
}
async function openTrash() {
  trashOpen.value = true
  try { trashJobs.value = await get('/jobs/trash') } catch (e) { toastError(e, '加载回收站失败') }
}
async function restoreJob(job) {
  try {
    await post(`/jobs/${job.id}/restore`)
    toast(`「${job.name}」已恢复`)
    trashJobs.value = trashJobs.value.filter(j => j.id !== job.id)
    await loadJobs(); loadStatus().catch(() => {})
  } catch (e) { toastError(e, '恢复失败') }
}
async function purgeJob(job) {
  if (!await confirmDialog({ title: '彻底删除', danger: true, confirmText: '确认彻底物理删除',
    message: `确定彻底删除任务「${job.name}」(#${job.id})？其历史日志将一并删除，不可恢复。` })) return
  try {
    await del(`/jobs/${job.id}?permanent=1`)
    toast('已彻底删除')
    trashJobs.value = trashJobs.value.filter(j => j.id !== job.id)
  } catch (e) { toastError(e, '删除失败') }
}
async function deleteGroup(g) {
  if (!await confirmDialog({ title: '删除服务', danger: true, confirmText: '移入回收站',
    message: `确定删除「${g.name}」及其全部 ${g.jobs.length} 个子任务？将移入回收站保留 7 天，可恢复。` })) return
  try {
    for (const j of g.jobs) await del(`/jobs/${j.id}`)
    toast('已移入回收站，7 天内可恢复'); await loadJobs(); loadLogs().catch(() => {})
  } catch (e) { toastError(e, '删除失败') }
}
async function saveAsTemplate() {
  if (!await confirmDialog({ title: '另存为模板', message: `把「${editing.value.name}」的参数提取为任务模板？` })) return
  try {
    const payload = jobForm.value.build()
    delete payload.accountId
    await post('/templates', { ...payload, name: `${payload.name} (模板)`, templateId: null })
    toast('模板已创建'); loadTemplates().catch(() => {})
  } catch (e) { toastError(e, '创建模板失败') }
}
function toggleSelect(id) { selected.has(id) ? selected.delete(id) : selected.add(id) }
async function batchEnabled(v) {
  try {
    for (const id of selected) {
      await put(`/jobs/${id}`, { enabled: v ? 1 : 0 })
    }
    toast(v ? '已批量启用' : '已批量暂停'); await loadJobs()
  } catch (e) { toastError(e) }
}
async function batchRun() {
  const ids = [...selected]
  toast(`依次运行 ${ids.length} 个任务（间隔 3 秒）`)
  for (const id of ids) {
    const job = store.jobs.find(j => j.id === id)
    if (job) runJob(job, true).catch(() => {})
    await new Promise(r => setTimeout(r, 3000))
  }
}
async function batchDelete() {
  if (!await confirmDialog({ title: '批量删除', danger: true, confirmText: '移入回收站',
    message: `确定删除选中的 ${selected.size} 个任务？将移入回收站保留 7 天，可恢复。` })) return
  try {
    for (const id of selected) await del(`/jobs/${id}`)
    selected.clear(); toast('已移入回收站，7 天内可恢复'); await loadJobs()
  } catch (e) { toastError(e, '删除失败') }
}
async function applyBatchWindow() {
  if (!isValidWindow(Number(batchWindow.start), Number(batchWindow.end))) {
    toast('时间窗无效：开始时间必须早于结束时间（0000–2359，结束时间最大 2400，且分钟位须小于 60）', 'error')
    return
  }
  try {
    for (const id of selected) await put(`/jobs/${id}`, { scheduleWindowStart: batchWindow.start, scheduleWindowEnd: batchWindow.end })
    windowModal.value = false; toast('时间窗口已更新'); await loadJobs()
  } catch (e) { toastError(e) }
}
</script>
