<template>
  <div class="space-y-4">
    <div class="card p-3 flex flex-wrap items-center gap-2">
      <select v-model="accountId" class="input !w-auto" @change="loadDialogs">
        <option v-for="a in store.accounts" :key="a.id" :value="a.id">账号 #{{ a.id }} · {{ a.name }}</option>
      </select>
      <button class="btn-ghost" :disabled="loadingDialogs" @click="loadDialogs">
        <span v-if="loadingDialogs" class="spin">⟳</span> 刷新会话
      </button>
    </div>

    <div class="card overflow-hidden grid md:grid-cols-[320px_1fr] min-h-[60dvh]">
      <div class="border-b md:border-b-0 md:border-r border-slate-100 flex flex-col max-h-[40dvh] md:max-h-none">
        <div class="p-3">
          <input v-model="search" class="input" placeholder="搜索聊天、群组、机器人..." />
        </div>
        <div class="overflow-y-auto flex-1">
          <button v-for="d in filteredDialogs" :key="d.chatId"
            class="w-full text-left px-4 py-3 min-h-[40px] flex items-center gap-3 hover:bg-slate-50"
            :class="{ 'bg-blue-50': current?.chatId === d.chatId }" @click="openDialog(d)">
            <span class="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold shrink-0">
              {{ (d.name || '?').slice(0, 1) }}
            </span>
            <span class="flex-1 min-w-0">
              <span class="block text-[13px] font-medium text-slate-800 truncate">{{ d.name }}</span>
              <span class="block text-[12px] text-slate-400 truncate">{{ d.lastMessage?.text || '无消息' }}</span>
            </span>
            <span v-if="d.unreadCount" class="badge bg-blue-600 text-white border-blue-600">{{ d.unreadCount }}</span>
          </button>
          <p v-if="!filteredDialogs.length" class="p-8 text-center text-[13px] text-slate-400">未找到会话记录</p>
        </div>
      </div>

      <div class="flex flex-col min-h-[50dvh]">
        <template v-if="current">
          <div class="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
            <b class="text-[14px] flex-1 truncate">{{ current.name }}</b>
            <button class="btn-ghost" :disabled="loadingMsgs" @click="loadMessages">
              <span v-if="loadingMsgs" class="spin">⟳</span> 刷新消息
            </button>
          </div>
          <div ref="msgBox" class="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/60">
            <p v-if="loadingMsgs" class="text-center text-[13px] text-slate-400 py-8">正在拉取 Telegram 消息...</p>
            <p v-else-if="!messages.length" class="text-center text-[13px] text-slate-400 py-8">暂无历史消息记录</p>
            <div v-for="m in messages" :key="m.id" class="flex" :class="m.fromMe ? 'justify-end' : 'justify-start'">
              <div class="max-w-[85%] sm:max-w-[70%] px-4 py-2.5 rounded-2xl text-[13px] leading-relaxed break-words"
                :class="m.fromMe ? 'bg-blue-600 text-white rounded-br-md' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-md'">
                <p v-if="m.fromName && !m.fromMe" class="text-[11px] font-semibold text-blue-600 mb-0.5">{{ m.fromName }}</p>
                <p class="whitespace-pre-wrap">{{ m.text || (m.hasPhoto ? '[图片]' : m.hasDocument ? '[文件]' : m.hasSticker ? '[贴纸]' : '') }}</p>
                <div v-if="m.buttons" class="mt-2 space-y-1.5">
                  <div v-for="(row, ri) in m.buttons" :key="ri" class="flex flex-wrap gap-1.5">
                    <button v-for="(b, bi) in row" :key="bi"
                      class="min-h-[40px] px-3 rounded-xl text-[12px] font-medium border transition"
                      :class="m.fromMe ? 'border-blue-400 text-white hover:bg-blue-500' : 'border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100'"
                      @click="clickButton(m, b)">{{ b.text }}</button>
                  </div>
                </div>
                <p class="text-[10px] mt-1 text-right" :class="m.fromMe ? 'text-blue-200' : 'text-slate-400'">{{ fmtMsgTime(m.date) }}</p>
              </div>
            </div>
          </div>
          <div class="p-3 border-t border-slate-100 flex gap-2">
            <input v-model="draft" class="input flex-1" placeholder="输入消息或命令..." @keydown.enter="send" />
            <button class="btn-primary" :disabled="sending || !draft.trim()" @click="send">发送</button>
          </div>
        </template>
        <div v-else class="flex-1 flex flex-col items-center justify-center p-10 text-center">
          <p class="text-4xl">💬</p>
          <p class="font-bold text-slate-800 mt-3">请在左侧选择一个对话</p>
          <p class="text-[13px] text-slate-500 mt-1">支持实时查看群组、频道、机器人消息并可直接点击交互按钮</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, nextTick } from 'vue'
import { store, toast, toastError } from '../store.js'
import { get, post } from '../api.js'

const accountId = ref(store.accounts[0]?.id || null)
const dialogs = ref([])
const search = ref('')
const current = ref(null)
const messages = ref([])
const draft = ref('')
const loadingDialogs = ref(false)
const loadingMsgs = ref(false)
const sending = ref(false)
const msgBox = ref(null)

const filteredDialogs = computed(() => {
  const q = search.value.trim().toLowerCase()
  return dialogs.value.filter(d => !q || (d.name || '').toLowerCase().includes(q) || (d.username || '').toLowerCase().includes(q))
})
function fmtMsgTime(sec) {
  if (!sec) return ''
  return new Date(sec * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}
async function loadDialogs() {
  if (!accountId.value) return
  loadingDialogs.value = true
  try { dialogs.value = await get(`/tg-client/${accountId.value}/dialogs`) }
  catch (e) { toastError(e, '拉取会话失败'); dialogs.value = [] }
  finally { loadingDialogs.value = false }
}
async function openDialog(d) {
  current.value = d
  await loadMessages()
}
async function loadMessages() {
  if (!current.value) return
  loadingMsgs.value = true
  try {
    messages.value = await get(`/tg-client/${accountId.value}/messages/${current.value.chatId}?limit=50`)
    await nextTick()
    if (msgBox.value) msgBox.value.scrollTop = msgBox.value.scrollHeight
  } catch (e) { toastError(e, '拉取消息失败') }
  finally { loadingMsgs.value = false }
}
async function send() {
  if (!draft.value.trim() || !current.value) return
  sending.value = true
  try {
    await post(`/tg-client/${accountId.value}/messages/${current.value.chatId}`, { text: draft.value })
    draft.value = ''
    await loadMessages()
  } catch (e) { toastError(e, '发送失败') } finally { sending.value = false }
}
async function clickButton(m, b) {
  if (b.url) {
    if (!/^https?:\/\//i.test(b.url)) { toast('不支持的链接协议', 'error'); return }
    window.open(b.url, '_blank', 'noopener,noreferrer')
    return
  }
  try {
    const r = await post(`/tg-client/${accountId.value}/messages/${current.value.chatId}/${m.id}/button`, { data: b.data })
    if (r?.alert || r?.message) toast(r.alert || r.message)
    setTimeout(loadMessages, 1500)
  } catch (e) { toastError(e, '按钮点击失败') }
}
onMounted(loadDialogs)
</script>
