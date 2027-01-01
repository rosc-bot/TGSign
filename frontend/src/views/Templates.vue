<template>
  <div class="space-y-4">
    <div class="card p-3 flex flex-wrap items-center gap-2">
      <div class="relative flex-1 min-w-[180px]">
        <span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">🔍</span>
        <input v-model="search" class="input !pl-9" placeholder="搜索模板名称或机器人/服务器..." />
      </div>
      <div class="flex gap-1 overflow-x-auto">
        <button v-for="f in filters" :key="f.key" class="chip" :class="{ 'chip-active': filter === f.key }" @click="filter = f.key">{{ f.label }}</button>
      </div>
      <button class="btn-primary" @click="openCreate">+ 新建模板</button>
    </div>

    <div v-if="!filtered.length" class="card p-10 text-center">
      <p class="text-4xl">🗂️</p>
      <p class="font-bold text-slate-800 mt-3">暂无任务模板</p>
      <p class="text-[13px] text-slate-500 mt-1">创建模板后可批量派发到多个账号生成子任务。</p>
      <button class="btn-primary mt-4" @click="openCreate">立即创建第一个模板</button>
    </div>

    <div class="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
      <div v-for="t in filtered" :key="t.id" class="card p-5 flex flex-col">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="font-bold text-slate-900 truncate">{{ t.name }}</h3>
            <p class="font-mono text-[12px] text-slate-500 truncate">{{ t.botUsername }}</p>
          </div>
          <span class="badge" :class="JOB_TYPES[t.jobType]?.cls">{{ JOB_TYPES[t.jobType]?.emoji }} {{ JOB_TYPES[t.jobType]?.label }}</span>
        </div>
        <div class="mt-3 text-[13px] text-slate-600 space-y-1 flex-1">
          <p>{{ summary(t) }}</p>
          <p>调度周期：{{ cycle(t) }} · 执行窗口派发时指定</p>
          <p>关联任务数：<b>{{ t.linkedJobCount ?? 0 }}</b></p>
        </div>
        <div class="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
          <Toggle :model-value="t.enabled !== 0 && t.enabled !== false" @update:model-value="toggleEnabled(t, $event)" />
          <button class="btn-ghost !text-blue-700" @click="openCreateJobs(t)">批量建任务</button>
          <button class="icon-btn" title="复制模板" @click="duplicate(t)">⧉</button>
          <button class="icon-btn" title="编辑模板" @click="openEdit(t)">✏️</button>
          <button class="icon-btn !text-rose-500" title="删除模板" @click="remove(t)">🗑</button>
        </div>
      </div>
    </div>

    <Modal :open="formOpen" wide :title="editing ? `编辑模板 #${editing.id}` : '新建任务模板'" @close="formOpen = false">
      <JobForm v-if="formOpen" ref="jobForm" :initial="editing" is-template />
      <template #footer>
        <button class="btn-ghost" @click="formOpen = false">取消</button>
        <button class="btn-primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存模板' }}</button>
      </template>
    </Modal>

    <Modal :open="!!dispatch" wide title="从模板批量创建任务" subtitle="选择需要绑定该模板的账号并确认配置" @close="dispatch = null">
      <div v-if="dispatch" class="space-y-4">
        <div v-if="!available.length" class="py-8 text-center text-[13px] text-slate-400">所有账号均已有此模板的任务</div>
        <template v-else>
          <div class="flex items-center gap-2">
            <span class="text-[13px] font-medium">已选 {{ chosen.size }} 个账号</span>
            <button class="btn-ghost" @click="chooseAll">全选所有</button>
            <button class="btn-ghost" @click="chosen.clear()">取消全选</button>
          </div>
          <div class="space-y-2">
            <div v-for="a in available" :key="a.id" class="rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
              <label class="flex items-center gap-2 min-h-[40px] cursor-pointer text-[13px]">
                <input type="checkbox" class="w-4 h-4 accent-blue-600" :checked="chosen.has(a.id)" @change="toggleChoose(a.id)" />
                <b>{{ a.name }}</b><span class="text-slate-500">{{ a.phoneNumber }}</span>
                <span class="badge" :class="a.authStatus === 'authenticated' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'">
                  {{ a.authStatus === 'authenticated' ? '已认证' : '未认证' }}
                </span>
              </label>
              <div v-if="dispatch.jobType === 'embywatch' && chosen.has(a.id)" class="flex flex-wrap gap-2 mt-2">
                <input v-model="embyCreds[a.id].username" class="input flex-1 min-w-[140px]" placeholder="Emby 用户名" />
                <PasswordInput v-model="embyCreds[a.id].password" class="input flex-1 min-w-[140px]" placeholder="Emby 密码" />
              </div>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-4">
            <div><label class="label">窗口起 HHMM</label><input v-model.number="dispatchWindow.start" type="number" min="0" max="2359" class="input font-mono" /></div>
            <div><label class="label">窗口止 HHMM</label><input v-model.number="dispatchWindow.end" type="number" min="1" max="2400" class="input font-mono" /></div>
          </div>
        </template>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="dispatch = null">取消</button>
        <button class="btn-primary" :disabled="!chosen.size || saving" @click="createJobs">立即创建任务 ({{ chosen.size }})</button>
      </template>
    </Modal>
  </div>
</template>

<script setup>
import { ref, computed, reactive } from 'vue'
import { store, toast, toastError, confirmDialog, loadTemplates, loadJobs, parseConfig, JOB_TYPES, isValidWindow } from '../store.js'
import { get, post, put, del } from '../api.js'
import Modal from '../components/Modal.vue'
import Toggle from '../components/Toggle.vue'
import JobForm from '../components/JobForm.vue'
import PasswordInput from '../components/PasswordInput.vue'

const search = ref('')
const filter = ref('all')
const formOpen = ref(false)
const editing = ref(null)
const saving = ref(false)
const jobForm = ref(null)
const dispatch = ref(null)
const available = ref([])
const chosen = reactive(new Set())
const embyCreds = reactive({})
const dispatchWindow = reactive({ start: 1000, end: 2200 })

const filters = [
  { key: 'all', label: '全部' }, { key: 'checkin', label: 'TG签到' },
  { key: 'embywatch', label: 'Emby观影' }, { key: 'custom', label: '自定义' }
]
const filtered = computed(() => store.templates.filter(t => {
  if (filter.value === 'custom' && !['custom', 'autoreg'].includes(t.jobType)) return false
  if (!['all', 'custom'].includes(filter.value) && t.jobType !== filter.value) return false
  const q = search.value.trim().toLowerCase()
  return !q || t.name.toLowerCase().includes(q) || (t.botUsername || '').toLowerCase().includes(q)
}))
function summary(t) {
  const c = parseConfig(t)
  if (t.jobType === 'embywatch') return `播放 ${c.playDuration ?? 120}秒保活`
  if (t.jobType === 'checkin') return `命令 ${t.startCommand || '/start'} · 按钮「${(t.checkinButton || '签到').replace(/[{}]/g, '')}」`
  return '通用流程模板'
}
function cycle(t) {
  if (t.runEveryDaysMax) return `每 ${t.runEveryDays}-${t.runEveryDaysMax} 天`
  return t.runEveryDays > 1 ? `每 ${t.runEveryDays} 天` : '每天'
}
function openCreate() { editing.value = null; formOpen.value = true }
function openEdit(t) { editing.value = t; formOpen.value = true }
async function save() {
  saving.value = true
  try {
    const payload = jobForm.value.build()
    if (editing.value) { await put(`/templates/${editing.value.id}`, payload); toast('模板已保存并同步关联任务') }
    else { await post('/templates', payload); toast('模板已创建') }
    formOpen.value = false
    await loadTemplates(); loadJobs().catch(() => {})
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function toggleEnabled(t, v) {
  try { await put(`/templates/${t.id}`, { enabled: v }); t.enabled = v; toast(v ? '模板已启用' : '模板已暂停') }
  catch (e) { toastError(e) }
}
async function duplicate(t) {
  try { await post(`/templates/${t.id}/duplicate`); toast('模板已复制'); await loadTemplates() }
  catch (e) { toastError(e, '复制失败') }
}
async function remove(t) {
  if (!await confirmDialog({ title: '删除模板', danger: true, confirmText: '确认删除',
    message: `确定删除模板「${t.name}」？关联任务将被解绑但不删除。` })) return
  try { await del(`/templates/${t.id}`); toast('模板已删除'); await loadTemplates(); loadJobs().catch(() => {}) }
  catch (e) { toastError(e, '删除失败') }
}
async function openCreateJobs(t) {
  dispatch.value = t
  chosen.clear()
  try {
    available.value = await get(`/templates/${t.id}/available-accounts`)
    for (const a of available.value) {
      chosen.add(a.id)
      embyCreds[a.id] = { username: '', password: '' }
    }
  } catch (e) { toastError(e, '加载可用账号失败'); available.value = [] }
}
function chooseAll() { available.value.forEach(a => chosen.add(a.id)) }
function toggleChoose(id) { chosen.has(id) ? chosen.delete(id) : chosen.add(id) }
async function createJobs() {
  if (!chosen.size) { toast('请至少选择一个账号', 'error'); return }
  if (!isValidWindow(Number(dispatchWindow.start), Number(dispatchWindow.end))) {
    toast('时间窗无效：开始时间必须早于结束时间（0000–2359，结束时间最大 2400，且分钟位须小于 60）', 'error')
    return
  }
  if (dispatch.value.jobType === 'embywatch') {
    for (const id of chosen) {
      const c = embyCreds[id] || {}
      if (!String(c.username || '').trim() || !String(c.password || '')) {
        const a = available.value.find(x => x.id === id)
        toast(`请填写账号「${a?.name || id}」的 Emby 用户名和密码`, 'error')
        return
      }
    }
  }
  saving.value = true
  try {
    const jobs = [...chosen].map(id => {
      const a = available.value.find(x => x.id === id)
      const j = { name: `${dispatch.value.name} - ${a?.name || id}`, accountId: id }
      if (dispatch.value.jobType === 'embywatch') {
        const c = embyCreds[id] || {}
        j.config = { username: c.username, password: c.password, accounts: [{ username: c.username, password: c.password }] }
      }
      return j
    })
    const r = await post(`/templates/${dispatch.value.id}/create-jobs`, {
      jobs, scheduleWindowStart: dispatchWindow.start, scheduleWindowEnd: dispatchWindow.end
    })
    toast(`已创建 ${r.created ?? jobs.length} 个任务`)
    dispatch.value = null
    await loadTemplates(); loadJobs().catch(() => {})
  } catch (e) { toastError(e, '创建失败') } finally { saving.value = false }
}
</script>
