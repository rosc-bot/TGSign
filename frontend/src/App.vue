<template>
  <!-- 登录页 -->
  <div v-if="!store.loggedIn" class="min-h-dvh flex items-center justify-center p-4 relative overflow-hidden">
    <form class="card relative w-full max-w-[400px] p-7 sm:p-9 page-in" @submit.prevent="login">
      <div class="w-11 h-11 rounded-lg bg-[#d99a3d] text-[#1a1408] text-xl font-black flex items-center justify-center">签</div>
      <h1 class="mt-5 text-[24px] leading-tight font-black tracking-tight text-white">媒体控制台</h1>
      <p class="mt-1.5 text-[14px] text-slate-400">媒体保活与自动化签到中心</p>
      <div class="mt-8 space-y-4">
        <div>
          <label class="label">管理员账号</label>
          <input v-model="username" class="input !min-h-[50px] !text-[15px]" placeholder="请输入用户名" autocomplete="username" required />
        </div>
        <div>
          <label class="label">管理员密码</label>
          <PasswordInput v-model="password" class="input !min-h-[50px] !text-[15px]" placeholder="请输入密码" autocomplete="current-password" required />
        </div>
        <p v-if="loginError" class="px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-400/30 text-[13px] text-rose-300">{{ loginError }}</p>
        <button class="w-full min-h-[50px] rounded-lg bg-[#d99a3d] text-[#1a1408] text-[15px] font-bold hover:brightness-110 active:scale-[.99] transition disabled:opacity-60" :disabled="loggingIn">
          <span v-if="loggingIn" class="spin inline-block">⟳</span> {{ loggingIn ? '正在验证…' : '登录' }}
        </button>
        
      </div>
    </form>
    <Toasts />
  </div>

  <!-- 主界面：无侧边栏，顶栏 + 底部悬浮导航 -->
  <div v-else class="min-h-dvh flex flex-col">
    <header class="sticky top-0 z-20 backdrop-blur-xl bg-[#0c1118]/90 border-b border-white/[.07]">
      <div class="max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
        <div class="w-9 h-9 rounded-lg bg-[#d99a3d] text-[#1a1408] text-[16px] font-black flex items-center justify-center shrink-0">管</div>
        <div class="flex-1 min-w-0">
          <p class="text-[11px] font-bold tracking-[.14em] text-slate-500 flex items-center gap-1.5">
            媒体签到保活
            <span class="hidden sm:inline-flex items-center gap-1 text-slate-500 tracking-normal font-semibold">
              · <span class="w-2 h-2 rounded-full bg-emerald-400 pulse-dot"></span>节点出口 {{ exitName }}
            </span>
          </p>
          <h2 class="text-[17px] sm:text-[20px] font-black tracking-tight text-white truncate">{{ pageTitle }}</h2>
        </div>
        <span v-if="todayFailed" class="badge bg-rose-500/15 text-rose-300 border-rose-400/40 cursor-pointer" @click="goLogs(bjToday())">今日异常 {{ todayFailed }}</span>
        <button class="icon-btn" title="刷新全部数据" :disabled="store.loading" @click="refreshAll">
          <span :class="{ spin: store.loading }">⟳</span>
        </button>
        <button class="icon-btn hover:!bg-rose-500/15 hover:!text-rose-300" title="退出控制台" @click="logout">⇥</button>
      </div>
    </header>

    <main class="flex-1 px-4 sm:px-6 py-6 pb-32 max-w-[1400px] w-full mx-auto">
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
    <nav class="fixed bottom-0 inset-x-0 z-30 border-t border-white/[.08] bg-[#0e141d]/97 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
      <div class="grid grid-cols-4 max-w-[560px] mx-auto px-2 py-1.5">
        <button v-for="item in bottomNav" :key="item.key"
          class="relative flex flex-col items-center justify-center gap-1 min-h-[52px] rounded-lg text-[11px] font-bold transition"
          :class="isActive(item.key) ? 'text-[#1a1408] bg-[#d99a3d]' : 'text-slate-400 hover:text-white hover:bg-white/[.06]'"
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
  { key: 'dashboard', label: '大屏', icon: '◧' },
  { key: 'jobs', label: '任务', icon: '☰' },
  { key: 'logs', label: '日志', icon: '≡' },
  { key: 'settings', label: '设置', icon: '⚙' }
]
const titles = {
  jobs: '任务', templates: '任务模板',
  messenger: 'Telegram 会话', accounts: 'Telegram 账号',
  dashboard: '今日概览', logs: '执行日志',
  settings: '设置', help: '使用指南'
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
