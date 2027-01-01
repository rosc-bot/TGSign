<template>
  <div class="space-y-4">
    <div class="card p-5 flex flex-wrap items-center gap-3">
      <div class="flex-1 min-w-[220px]">
        <h3 class="font-bold text-slate-900">Telegram 授权会话列表</h3>
        <p class="text-[13px] text-slate-500">管理已绑定的 Telegram 账号与自动化执行客户端</p>
      </div>
      <button class="btn-primary" @click="openAdd">+ 添加账户</button>
      <button class="btn-ghost" @click="bulkOpen = true">批量添加账户</button>
    </div>

    <div class="card overflow-hidden">
      <div class="md:hidden divide-y divide-slate-100">
        <div v-for="a in store.accounts" :key="a.id" class="p-4">
          <div class="flex items-center gap-2 flex-wrap">
            <b class="text-[14px]">{{ a.name }}</b>
            <span class="badge bg-blue-50 text-blue-700 border-blue-200">ANDROID</span>
            <span class="badge" :class="authCls(a)">{{ authText(a) }}</span>
          </div>
          <p class="text-[13px] text-slate-500 mt-1 font-mono">{{ a.phoneNumber }} · {{ a.tgUsername ? '@' + a.tgUsername : '未设置用户名' }}</p>
          <p class="text-[12px] text-slate-400 mt-0.5">{{ a.resolvedDeviceModel || '—' }} · 绑定于 {{ fmtTime(a.createdAt) }}</p>
          <div class="flex flex-wrap gap-2 mt-3">
            <button v-if="a.authStatus !== 'authenticated'" class="btn-primary" @click="startAuth(a)">认证登录</button>
            <button class="btn-ghost" @click="refreshMeta(a)">刷新元数据</button>
            <button class="btn-ghost" @click="openEdit(a)">编辑</button>
            <button class="btn-ghost !text-rose-600" @click="remove(a)">删除</button>
          </div>
        </div>
        <p v-if="!store.accounts.length" class="p-8 text-center text-[13px] text-slate-400">暂无账号</p>
      </div>
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full">
          <thead><tr>
            <th class="th">名称</th><th class="th">手机号码</th><th class="th">TG 用户名</th>
            <th class="th">状态</th><th class="th">设备型号</th><th class="th">绑定时间</th><th class="th">操作</th>
          </tr></thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="a in store.accounts" :key="a.id" class="hover:bg-slate-50">
              <td class="td"><b>{{ a.name }}</b> <span class="badge bg-blue-50 text-blue-700 border-blue-200 ml-1">ANDROID</span></td>
              <td class="td font-mono">{{ a.phoneNumber }}</td>
              <td class="td font-mono">{{ a.tgUsername ? '@' + a.tgUsername : '未设置' }}</td>
              <td class="td"><span class="badge" :class="authCls(a)">{{ authText(a) }}</span></td>
              <td class="td">{{ a.resolvedDeviceModel || '—' }}</td>
              <td class="td font-mono whitespace-nowrap">{{ fmtTime(a.createdAt) }}</td>
              <td class="td">
                <div class="flex gap-1.5">
                  <button v-if="a.authStatus !== 'authenticated'" class="btn-primary" @click="startAuth(a)">认证登录</button>
                  <button class="icon-btn" title="刷新元数据" @click="refreshMeta(a)">⟳</button>
                  <button class="icon-btn" title="编辑" @click="openEdit(a)">✏️</button>
                  <button class="icon-btn !text-rose-500" title="删除" @click="remove(a)">🗑</button>
                </div>
              </td>
            </tr>
            <tr v-if="!store.accounts.length"><td colspan="7" class="td text-center text-slate-400 py-8">暂无账号</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <Modal :open="addOpen || !!editing" :title="editing ? '编辑 Telegram 账户' : '添加 Telegram 账户'" @close="closeForm">
      <div class="space-y-4">
        <div><label class="label">显示名称</label><input v-model="form.name" class="input" placeholder="如：我的主号" /></div>
        <div><label class="label">手机号码（带国际区号）</label><input v-model="form.phoneNumber" class="input font-mono" placeholder="+8613800000000" /></div>
        <div class="grid sm:grid-cols-2 gap-4">
          <div><label class="label">API ID（可选，留空使用默认）</label><input v-model="form.apiId" class="input font-mono" /></div>
          <div><label class="label">API Hash（可选）</label><input v-model="form.apiHash" class="input font-mono" /></div>
        </div>
        <div>
          <label class="label">绑定出口代理</label>
          <select v-model="form.proxyId" class="input">
            <option :value="null">直连</option>
            <option v-for="p in proxies()" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div><label class="label">备注信息</label><input v-model="form.notes" class="input" /></div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="closeForm">取消</button>
        <button class="btn-primary" :disabled="saving" @click="save">保存账户</button>
      </template>
    </Modal>

    <Modal :open="bulkOpen" title="批量添加账户" @close="bulkOpen = false">
      <p class="text-[13px] text-slate-500 mb-3">每行一个账户，格式为 <span class="font-mono">手机号----API地址</span>。只填手机号则仅创建账户。</p>
      <textarea v-model="bulkText" rows="6" class="input font-mono" placeholder="+8613800000000----https://..."></textarea>
      <template #footer>
        <button class="btn-ghost" @click="bulkOpen = false">取消</button>
        <button class="btn-primary" :disabled="saving" @click="bulkAdd">开始批量处理</button>
      </template>
    </Modal>

    <Modal :open="!!authAccount" title="Telegram 认证登录" @close="authAccount = null">
      <div v-if="authAccount" class="space-y-4">
        <p class="text-[13px] text-slate-600">账号「{{ authAccount.name }}」{{ authStep === '2fa' ? '需要输入两步验证密码' : '验证码已发送到 Telegram，请查收后输入' }}。</p>
        <div v-if="authStep !== '2fa'">
          <label class="label">验证码</label>
          <input v-model="authCode" class="input font-mono" placeholder="5 位验证码" />
          <button class="btn-ghost mt-2" @click="resend">改走短信重发</button>
        </div>
        <div v-else>
          <label class="label">两步验证密码</label>
          <PasswordInput v-model="authPassword" class="input" />
        </div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="authAccount = null">取消</button>
        <button class="btn-primary" :disabled="saving" @click="verifyAuth">提交验证</button>
      </template>
    </Modal>
  </div>
</template>

<script setup>
import { ref, reactive } from 'vue'
import { store, toast, toastError, confirmDialog, loadAccounts, proxies, fmtTime } from '../store.js'
import { post, put, del } from '../api.js'
import Modal from '../components/Modal.vue'
import PasswordInput from '../components/PasswordInput.vue'

const addOpen = ref(false)
const bulkOpen = ref(false)
const editing = ref(null)
const saving = ref(false)
const bulkText = ref('')
const form = reactive({ name: '', phoneNumber: '', apiId: '', apiHash: '', proxyId: null, notes: '' })
const authAccount = ref(null)
const authStep = ref('code')
const authCode = ref('')
const authPassword = ref('')

function authText(a) {
  return { authenticated: '已认证 ✓', pending_code: '待验证码', pending_2fa: '待两步验证', unauthenticated: '未认证' }[a.authStatus] || a.authStatus
}
function authCls(a) {
  return a.authStatus === 'authenticated'
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : 'bg-rose-50 text-rose-700 border-rose-200'
}
function resetForm() { Object.assign(form, { name: '', phoneNumber: '', apiId: '', apiHash: '', proxyId: null, notes: '' }) }
function openAdd() { editing.value = null; resetForm(); addOpen.value = true }
function closeForm() { addOpen.value = false; editing.value = null; resetForm() }
function openEdit(a) {
  editing.value = a
  Object.assign(form, { name: a.name, phoneNumber: a.phoneNumber, apiId: a.apiId || '', apiHash: '', proxyId: a.proxyId ?? null, notes: a.notes || '' })
}
async function save() {
  saving.value = true
  try {
    const payload = { name: form.name, phoneNumber: form.phoneNumber, proxyId: form.proxyId, notes: form.notes }
    if (form.apiId) payload.apiId = Number(form.apiId) || form.apiId
    if (form.apiHash) payload.apiHash = form.apiHash
    if (editing.value) { await put(`/accounts/${editing.value.id}`, payload); toast('账户已保存') }
    else { await post('/accounts', payload); toast('账户已创建！请点击认证') }
    closeForm(); await loadAccounts()
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function bulkAdd() {
  saving.value = true
  try {
    await post('/accounts/bulk-add', { text: bulkText.value, options: {} })
    toast('批量处理已启动'); bulkOpen.value = false; await loadAccounts()
  } catch (e) { toastError(e, '批量添加失败') } finally { saving.value = false }
}
async function refreshMeta(a) {
  try { await post(`/accounts/${a.id}/refresh-tg-meta`); toast('元数据已刷新'); await loadAccounts() }
  catch (e) { toastError(e, '刷新失败') }
}
async function remove(a) {
  if (!await confirmDialog({ title: '删除账号', danger: true, confirmText: '确认删除',
    message: `确定删除账号「${a.name}」？` })) return
  try { await del(`/accounts/${a.id}`); toast('账号已删除'); await loadAccounts() }
  catch (e) { toastError(e, '删除失败') }
}
async function startAuth(a) {
  try {
    const r = await post(`/accounts/${a.id}/auth/request`)
    if (r.step === 'done') { toast('认证成功'); await loadAccounts(); return }
    authAccount.value = a
    authStep.value = r.step === '2fa' ? '2fa' : 'code'
    authCode.value = ''; authPassword.value = ''
    loadAccounts().catch(() => {})
  } catch (e) { toastError(e, '发起认证失败') }
}
async function resend() {
  try { await post(`/accounts/${authAccount.value.id}/auth/resend`); toast('已改走短信重发') }
  catch (e) { toastError(e) }
}
async function verifyAuth() {
  saving.value = true
  try {
    const body = authStep.value === '2fa' ? { password: authPassword.value } : { code: authCode.value }
    const r = await post(`/accounts/${authAccount.value.id}/auth/verify`, body)
    if (r.step === '2fa') { authStep.value = '2fa'; toast('验证码正确，请输入两步验证密码') }
    else { toast('认证成功'); authAccount.value = null; await loadAccounts() }
  } catch (e) { toastError(e, '验证失败') } finally { saving.value = false }
}
</script>
