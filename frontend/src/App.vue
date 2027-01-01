<template>
  <!-- 登录页 -->
  <div v-if="!store.loggedIn" class="min-h-dvh flex items-center justify-center p-4 relative overflow-hidden">
    <div class="absolute -top-32 -right-32 w-96 h-96 rounded-full bg-sky-500/20 blur-3xl pointer-events-none"></div>
    <div class="absolute -bottom-40 -left-32 w-[28rem] h-[28rem] rounded-full bg-indigo-500/20 blur-3xl pointer-events-none"></div>
    <form class="card relative w-full max-w-[430px] !rounded-[2rem] p-8 sm:p-10 page-in" @submit.prevent="login">
      <div class="w-16 h-16 rounded-[1.4rem] bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 text-white text-3xl font-black flex items-center justify-center shadow-2xl shadow-sky-500/40">签</div>
      <h1 class="mt-6 text-[28px] leading-tight font-black tracking-tight text-white">媒体控制台</h1>
      <p class="mt-1.5 text-[14px] text-slate-400">媒体保活与自动化签到中心</p>
      <div class="mt-8 space-y-4">
        <div>
          <label class="label">管理员账号</label>
          <input v-model="username" class="input !min-h-[50px] !text-[15px] !rounded-2xl" placeholder="请输入用户名" autocomplete="username" required />
        </div>
        <div>
          <label class="label">管理员密码</label>
          <PasswordInput v-model="password" class="input !min-h-[50px] !text-[15px] !rounded-2xl" placeholder="请输入密码" autocomplete="current-password" required />
        </div>
        <p v-if="loginError" class="px-4 py-3 rounded-2xl bg-rose-500/10 border border-rose-400/30 text-[13px] text-rose-300">⚠️ {{ loginError }}</p>
        <button class="w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-500 text-white text-[15px] font-bold shadow-xl shadow-sky-500/30 hover:brightness-110 active:scale-[.99] transition disabled:opacity-60" :disabled="loggingIn">
          <span v-if="loggingIn" class="spin inline-block">⟳</span> {{ loggingIn ? '正在验证...' : '立即登录 →' }}
        </button>
        <p class="text-center text-[12px] text-slate-500 pt-1">私有专属 · 自动化调度就绪</p>
      </div>
    </form>
    <Toasts />
  </div>

  <!-- 主界面：无侧边栏，顶栏 + 底部悬浮导航 -->
  <div v-else class="min-h-dvh flex flex-col">
    <header class="sticky top-0 z-20 backdrop-blur-xl bg-[#070b16]/80 border-b border-white/[.07]">
      <div class="max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
        <div class="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 text-white text-[16px] font-black flex items-center justify-center shrink-0 shadow-lg shadow-sky-500/35">管</div>
        <div class="flex-1 min-w-0">
          <p class="text-[11px] font-bold tracking-[.18em] text-sky-400 flex items-center gap-1.5">
            综合管理控制台
            <span class="hidden sm:inline-flex items-center gap-1 text-slate-500 tracking-normal font-semibold">
              · <span class="w-2 h-2 rounded-full bg-emerald-400 pulse-dot"></span>节点出口 {{ exitName }}
            </span>
          </p>
          <h2 class="text-lg sm:text-[22px] font-black tracking-tight text-white truncate">{{ pageTitle }}</h2>
        </div>
        <span v-if="todayFailed" class="badge bg-rose-500/15 text-rose-300 border-rose-400/40 cursor-pointer" @click="goLogs(bjToday())">⚠ 今日异常 {{ todayFailed }}</span>
        <button class="icon-btn" title="刷新全部数据" :disabled="store.loading" @click="refreshAll">
          <span :class="{ spin: store.loading }">⟳</span>
        </button>
        <button class="icon-btn hover:!bg-rose-500/15 hover:!text-rose-300" title="退出控制台" @click="logout">⇥</button>
      </div>
    </header>

    <main class="flex-1 px-4 sm:px-6 py-5 pb-32 max-w-[1400px] w-full mx-auto">
      <div :key="store.tab" class="page-in">
        <Dashboard v-if="store.tab === 'dashboard'" />
        <Jobs v-else-if="store.tab === 'jobs'" />
        <Templates v-else-if="store.tab === 'templates'" />
        <Messenger v-else-if="store.tab === 'messenger'" />
        <Accounts v-else-if="store.tab === 'accounts'" />
        <Logs v-else-if="store.tab === 'logs'" />
        <Settings v-else-if="store.tab === 'settings'" />
        <Help v-else-if="store.tab === 'help'" />
      </div>
    </main>

    <!-- 底部悬浮导航（桌面/移动一致）：只留大屏/任务/日志/设置 -->
    <nav class="fixed bottom-3 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[520px] z-30 rounded-[1.6rem] border border-white/10 bg-[#0c1426]/90 backdrop-blur-xl shadow-2xl shadow-black/60 pb-[env(safe-area-inset-bottom)]">
      <div class="grid grid-cols-4 px-1.5 py-1.5">
        <button v-for="item in bottomNav" :key="item.key"
          class="relative flex flex-col items-center justify-center gap-0.5 min-h-[54px] rounded-[1.15rem] text-[11px] font-bold transition"
          :class="isActive(item.key) ? 'text-white bg-gradient-to-br from-sky-500 to-indigo-500 shadow-lg shadow-sky-500/35' : 'text-slate-400 hover:text-white hover:bg-white/[.06]'"
          @click="go(item.key)">
          <span class="text-[19px] leading-none">{{ item.icon }}</span>
          {{ item.label }}
          <span v-if="item.key === 'dashboard' && todayFailed"
            class="absolute top-1 right-1/2 translate-x-7 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-[#0c1426]">
            {{ todayFailed }}
          </span>
          <span v-if="item.key === 'jobs' && store.jobs.length"
            class="absolute top-1 right-1/2 translate-x-7 min-w-[18px] h-[18px] px-1 rounded-full bg-white/[.14] text-slate-200 text-[10px] font-black flex items-center justify-center ring-2 ring-[#0c1426]">
            {{ store.jobs.length }}
          </span>
        </button>
      </div>
    </nav>

    <Toasts />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { store, toast, loadAll, loadLogs, loadStatus, loadJobs, todayStats, proxies, goLogs, bjToday, resolveConfirm } from './store.js'
import { post, setUnauthorizedHandler } from './api.js'
import Toasts from './components/Toasts.vue'
import PasswordInput from './components/PasswordInput.vue'
import Dashboard from './views/Dashboard.vue'
import Jobs from './views/Jobs.vue'
import Templates from './views/Templates.vue'
import Messenger from './views/Messenger.vue'
import Accounts from './views/Accounts.vue'
import Logs from './views/Logs.vue'
import Settings from './views/Settings.vue'
import Help from './views/Help.vue'

const username = ref(localStorage.getItem('saved_admin_user') || 'admin')
const password = ref('')
const loggingIn = ref(false)
const loginError = ref('')

const bottomNav = [
  { key: 'dashboard', label: '大屏', icon: '📊' },
  { key: 'jobs', label: '任务', icon: '🗂️' },
  { key: 'logs', label: '日志', icon: '📄' },
  { key: 'settings', label: '设置', icon: '⚙️' }
]
const titles = {
  jobs: '任务自动化调度中心', templates: '任务模板分发与复用中心',
  messenger: 'Telegram 会话消息收发器', accounts: 'Telegram 账号管理与会话',
  dashboard: '系统调度大屏与时间线', logs: '执行日志审计与追踪',
  settings: '系统调度与网络高级设置', help: '控制台全流程使用与防封指南'
}
const pageTitle = computed(() => titles[store.tab] || '')
const todayFailed = computed(() => todayStats().failed)
const exitName = computed(() => proxies()[0]?.name || '直连出口')

function go(tab) { if (tab !== 'logs') store.logDate = ''; store.tab = tab; window.scrollTo({ top: 0 }) }
// TG账号/消息/模板/帮助归到「设置」下高亮
function isActive(key) {
  if (key === 'settings') return ['settings', 'accounts', 'messenger', 'templates', 'help'].includes(store.tab)
  return store.tab === key
}
async function login() {
  loggingIn.value = true
  loginError.value = ''
  try {
    const r = await post('/auth/login', { username: username.value, password: password.value })
    localStorage.setItem('token', r.token)
    localStorage.setItem('saved_admin_user', username.value)
    store.loggedIn = true
    store.tab = 'dashboard'
    toast('登录成功！欢迎回来')
    await loadAll()
    if (store.loggedIn) startPolling()
  } catch (e) {
    loginError.value = e.message || '登录失败，请检查账号密码'
  } finally { loggingIn.value = false }
}
function logout() {
  localStorage.removeItem('token')
  store.loggedIn = false
  resolveConfirm(false)
  stopPolling()
  toast('已安全登出')
}
async function refreshAll() {
  try { await loadAll(); toast('数据已刷新') } catch (e) { toast(e.message, 'error') }
}

let pollTimer = null
function startPolling() {
  stopPolling()
  pollTimer = setInterval(() => {
    if (!store.loggedIn || document.hidden) return
    loadLogs().catch(() => {})
    loadStatus().catch(() => {})
    loadJobs().catch(() => {})
  }, 15000)
}
function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null }

setUnauthorizedHandler(() => {
  store.loggedIn = false
  resolveConfirm(false)
  stopPolling()
})

onMounted(async () => {
  if (store.loggedIn) {
    try {
      await loadAll()
      if (store.loggedIn) startPolling()
    } catch {
      if (!localStorage.getItem('token')) store.loggedIn = false
    }
  }
})
onUnmounted(stopPolling)
</script>
