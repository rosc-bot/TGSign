<template>
  <div class="space-y-4">
    <div v-if="form.templateId && !isTemplate" class="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-[13px] text-amber-700">
      该任务由模板托管：机器人 / 命令 / 按钮 / 重试 / 代理以外的字段以模板为准，修改模板会自动同步。
    </div>
    <div class="grid sm:grid-cols-2 gap-4">
      <div>
        <label class="label">{{ isTemplate ? '模板名称' : '任务名称' }} *</label>
        <input v-model="form.name" class="input" placeholder="如：示例签到 · 影视站" />
      </div>
      <div v-if="!isTemplate && form.jobType !== 'embywatch'">
        <label class="label">执行账户</label>
        <select v-model="form.accountId" class="input">
          <option :value="null">（不绑定）</option>
          <option v-for="a in store.accounts" :key="a.id" :value="a.id">{{ a.name }}（{{ a.phoneNumber }}）</option>
        </select>
      </div>
      <div>
        <label class="label">任务类型</label>
        <select v-model="form.jobType" class="input">
          <option value="checkin">⚡ Telegram 自动签到</option>
          <option value="embywatch">🎬 Emby 观影保活</option>
          <option value="custom">🛠️ 自定义操作动作流</option>
          <option value="autoreg">🚀 抢注与快速轮询</option>
        </select>
      </div>
      <div>
        <label class="label">{{ form.jobType === 'embywatch' ? 'Emby 服务器完整地址（主线路）*' : '目标机器人用户名' }}</label>
        <input v-model="form.botUsername" class="input font-mono" :placeholder="form.jobType === 'embywatch' ? 'https://emby.example.com' : 'demo_sign_bot'" />
      </div>
    </div>

    <!-- checkin -->
    <template v-if="form.jobType === 'checkin'">
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="label">启动命令</label>
          <select v-model="cmdMode" class="input">
            <option value="default">(默认) /start</option>
            <option value="custom">自定义命令…</option>
          </select>
          <input v-if="cmdMode === 'custom'" v-model="form.startCommand" class="input mt-2 font-mono" placeholder="/checkin" />
        </div>
        <div>
          <label class="label">签到按钮模式</label>
          <select v-model="btnMode" class="input">
            <option value="default">(默认) 签到</option>
            <option value="ai">🤖 AI 智能视觉识别与审核</option>
            <option value="any">🎲 随机点击按钮</option>
            <option value="custom">✏️ 自定义按钮文字…</option>
          </select>
          <input v-if="btnMode === 'custom'" v-model="customBtn" class="input mt-2" placeholder="按钮文字" />
          <input v-if="btnMode === 'ai'" v-model="aiPrompt" class="input mt-2" placeholder="AI 智能提示词（可选）" />
        </div>
        <div>
          <label class="label">成功包含文字（可选）</label>
          <input v-model="cfg.successContains" class="input" placeholder="如：签到成功" />
        </div>
        <div>
          <label class="label">失败包含文字（可选）</label>
          <input v-model="cfg.failContains" class="input" placeholder="如：已签到" />
        </div>
        <div>
          <label class="label">出口代理</label>
          <select v-model="cfg.proxyId" class="input">
            <option :value="null">跟随账户设置</option>
            <option v-for="p in proxies()" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <p class="text-[11px] text-slate-400 mt-1">仅供浏览器/小程序验证，TG 连接始终走账户代理。</p>
        </div>
        <div class="space-y-2 pt-1">
          <label class="flex items-center gap-2 min-h-[40px] text-[13px] text-slate-700 cursor-pointer">
            <input type="checkbox" v-model="aiCaptcha" class="w-4 h-4 accent-blue-600" /> AI 识别图片验证码
            <input v-if="aiCaptcha" v-model.number="captchaLen" type="number" min="1" class="input !w-20 !min-h-[36px]" placeholder="字符数" />
          </label>
          <label class="flex items-center gap-2 min-h-[40px] text-[13px] text-slate-700 cursor-pointer">
            <input type="checkbox" v-model="cfg.cfChallenge" class="w-4 h-4 accent-blue-600" /> 开启 Cloudflare 验证（Turnstile 浏览器求解）
          </label>
        </div>
      </div>
    </template>

    <!-- embywatch -->
    <template v-if="form.jobType === 'embywatch'">
      <div>
        <label class="label">备用线路（可选，主线路失败自动按顺序尝试）</label>
        <div v-for="(u, i) in backupRoutes" :key="i" class="flex flex-wrap gap-2 mb-2">
          <input v-model="backupRoutes[i]" class="input flex-1 min-w-[220px] font-mono" :placeholder="`备用线路 ${i + 1}：https://emby2.example.com`" />
          <button v-if="i > 0" class="btn-ghost" @click="moveRoute(i, -1)">上移</button>
          <button v-if="i < backupRoutes.length - 1" class="btn-ghost" @click="moveRoute(i, 1)">下移</button>
          <button class="btn-ghost !text-rose-600" @click="backupRoutes.splice(i, 1)">移除</button>
        </div>
        <button class="btn-ghost" @click="backupRoutes.push('')">+ 添加备用线路</button>
        <p class="text-[11px] text-slate-400 mt-1">同一 Emby 的不同域名/入口填这里；运行时主线路出问题会自动切到下一条，全部失败才报错。</p>
      </div>
      <div>
        <label class="label">Emby 登录账号</label>
        <div v-for="(acc, i) in embyAccounts" :key="i" class="flex flex-wrap gap-2 mb-2">
          <input v-model="acc.username" class="input flex-1 min-w-[140px]" placeholder="用户名" />
          <PasswordInput v-model="acc.password" class="input flex-1 min-w-[140px]" placeholder="密码" />
          <button v-if="embyAccounts.length > 1" class="btn-ghost !text-rose-600" @click="embyAccounts.splice(i, 1)">移除此账号</button>
        </div>
        <button class="btn-ghost" @click="embyAccounts.push({ username: '', password: '' })">+ 添加账号</button>
      </div>
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="label">播放时长（秒）</label>
          <input v-model.number="cfg.playDuration" type="number" class="input" />
        </div>
        <div>
          <label class="label">周期排程天数（固定值如 7，或范围 7-15）</label>
          <input v-model="runEveryText" class="input font-mono" placeholder="7-15" />
        </div>
        <div>
          <label class="label">客户端 UA</label>
          <select v-model="uaMode" class="input">
            <option value="">跟随系统全局默认</option>
            <option v-for="p in uaPresets" :key="p.name" :value="p.value">{{ p.name }}</option>
            <option value="__custom">✏️ 自定义…</option>
          </select>
          <input v-if="uaMode === '__custom'" v-model="cfg.userAgent" class="input mt-2 font-mono" placeholder="自定义 User-Agent" />
          <p v-if="uaMode === ''" class="text-[11px] text-slate-400 mt-1 break-all">将跟随全局：{{ globalUa }} / 设备 {{ globalDeviceName }}</p>
          <p v-else-if="cfg.userAgent" class="text-[11px] text-slate-400 mt-1 break-all">当前选用：{{ cfg.userAgent }}</p>
        </div>
        <div>
          <label class="label">设备名称（报给 Emby 后台）</label>
          <input v-model="cfg.deviceName" class="input" :placeholder="uaMode === '' ? `跟随全局（${globalDeviceName}）` : '如 Windows / Android / iPhone'" />
          <p class="text-[11px] text-slate-400 mt-1">{{ uaMode === '__custom' ? '自定义 UA 请手动填与平台一致的设备名' : uaMode === '' ? '留空跟随全局设备名' : '已按预设自动填，可手动改' }}</p>
        </div>
        <div>
          <label class="label">绑定出口代理</label>
          <select v-model="cfg.proxyId" class="input">
            <option :value="null">直连</option>
            <option v-for="p in proxies()" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div>
          <label class="label">限定媒体库（可选，名称或序号）</label>
          <input v-model="cfg.library" class="input" />
        </div>
      </div>
      <div class="grid sm:grid-cols-2 gap-1">
        <label v-for="s in embySwitches" :key="s.key" class="flex items-center gap-2 min-h-[40px] text-[13px] text-slate-700 cursor-pointer">
          <input type="checkbox" v-model="cfg[s.key]" class="w-4 h-4 accent-blue-600" /> {{ s.label }}
        </label>
      </div>
    </template>

    <!-- custom -->
    <template v-if="form.jobType === 'custom'">
      <div>
        <label class="label">动作流 JSON（Actions）</label>
        <textarea v-model="actionsText" rows="8" class="input font-mono" placeholder='[{"type":"command","content":"/start"}]'></textarea>
        <p class="text-[11px] text-slate-400 mt-1">保存时会校验 JSON 格式。目标对象/触发指令写在 actions 里。</p>
      </div>
    </template>

    <!-- autoreg -->
    <template v-if="form.jobType === 'autoreg'">
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="label">注册码监听群组 *（链接/@username/ID）</label>
          <input v-model="cfg.groupId" class="input font-mono" />
        </div>
        <div>
          <label class="label">注册用户名 *（支持 {word:6}/{num:4}/{uuid}）</label>
          <input v-model="cfg.signupUsername" class="input font-mono" />
        </div>
        <div>
          <label class="label">注册码前缀</label>
          <input v-model="cfg.codePrefix" class="input font-mono" />
        </div>
        <div>
          <label class="label">或注册码正则（与前缀至少填一项）</label>
          <input v-model="cfg.codeRegex" class="input font-mono" />
        </div>
        <div>
          <label class="label">监听时长（分钟）</label>
          <input v-model.number="cfg.listenMinutes" type="number" class="input" />
        </div>
        <div>
          <label class="label">注册按钮文字（可选）</label>
          <input v-model="cfg.registerButton" class="input" />
        </div>
      </div>
      <label class="flex items-center gap-2 min-h-[40px] text-[13px] text-slate-700 cursor-pointer">
        <input type="checkbox" v-model="cfg.clickAfterCode" class="w-4 h-4 accent-blue-600" /> 拿到注册码后自动点击注册按钮并提交
      </label>
    </template>

    <div class="grid grid-cols-3 gap-4">
      <div>
        <label class="label">窗口起 HHMM</label>
        <input v-model.number="form.scheduleWindowStart" type="number" min="0" max="2359" class="input font-mono" />
      </div>
      <div>
        <label class="label">窗口止 HHMM</label>
        <input v-model.number="form.scheduleWindowEnd" type="number" min="1" max="2400" class="input font-mono" />
      </div>
      <div>
        <label class="label">最大重试次数</label>
        <input v-model.number="form.retryMax" type="number" min="0" max="20" class="input" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue'
import { store, parseConfig, proxies, isValidWindow } from '../store.js'
import PasswordInput from './PasswordInput.vue'

const props = defineProps({ initial: Object, isTemplate: Boolean })
const src = props.initial || {}
const cfg0 = parseConfig(src)

const form = reactive({
  id: src.id || null,
  name: src.name || '',
  accountId: src.accountId ?? null,
  jobType: src.jobType || 'checkin',
  botUsername: src.botUsername || '',
  startCommand: src.startCommand || '/start',
  checkinButton: src.checkinButton || '签到',
  retryMax: src.retryMax ?? 2,
  scheduleWindowStart: src.scheduleWindowStart ?? (src.jobType === 'checkin' || !src.id ? 800 : 1000),
  scheduleWindowEnd: src.scheduleWindowEnd ?? 2200,
  runEveryDays: src.runEveryDays ?? 1,
  runEveryDaysMax: src.runEveryDaysMax ?? null,
  templateId: src.templateId ?? null,
  enabled: src.enabled !== 0 && src.enabled !== false
})
const cfg = reactive({
  successContains: cfg0.successContains || '', failContains: cfg0.failContains || '',
  cfChallenge: !!cfg0.cfChallenge, proxyId: cfg0.proxyId ?? null,
  playDuration: cfg0.playDuration ?? 120, userAgent: cfg0.userAgent || '', deviceName: cfg0.deviceName || '',
  library: cfg0.library || '',
  markWatched: cfg0.markWatched === true, verifyPlayable: cfg0.verifyPlayable !== false,
  sequencePlay: cfg0.sequencePlay !== false, realWatch: !!cfg0.realWatch,
  groupId: cfg0.groupId || '', codePrefix: cfg0.codePrefix || '', codeRegex: cfg0.codeRegex || '',
  signupUsername: cfg0.signupUsername || '', registerButton: cfg0.registerButton || '',
  listenMinutes: cfg0.listenMinutes ?? 10, clickAfterCode: cfg0.clickAfterCode !== false
})
const embyAccounts = ref(
  Array.isArray(cfg0.accounts) && cfg0.accounts.length
    ? cfg0.accounts.map(a => ({ username: a.username || '', password: a.password || '' }))
    : [{ username: cfg0.username || '', password: cfg0.password || '' }]
)
const normUrl = u => String(u || '').trim().replace(/\/+$/, '')
const backupRoutes = ref(
  (Array.isArray(cfg0.serverUrls) ? cfg0.serverUrls : [])
    .map(normUrl)
    .filter(u => u && u.toLowerCase() !== normUrl(src.botUsername).toLowerCase())
)
function moveRoute(i, d) {
  const j = i + d
  if (j < 0 || j >= backupRoutes.value.length) return
  const t = backupRoutes.value[i]
  backupRoutes.value[i] = backupRoutes.value[j]
  backupRoutes.value[j] = t
}
const actionsText = ref(JSON.stringify(cfg0.actions || [], null, 2))
const embySwitches = [
  { key: 'markWatched', label: '播放完毕后标记已看' },
  { key: 'verifyPlayable', label: '上报前校验文件真实可播' },
  { key: 'sequencePlay', label: '顺序播放续播' },
  { key: 'realWatch', label: '真实观看拉流' }
]
const uaPresets = computed(() => { try { return JSON.parse(store.settings.ua_presets || '[]') } catch { return [] } })
const globalUa = computed(() => store.settings.default_ua || 'HillsLite/1.7.2')
const globalDeviceName = computed(() => store.settings.default_device_name || 'Windows')
function presetDeviceName(p) {
  if (!p) return ''
  if (p.deviceName) return p.deviceName
  const s = `${p.name} ${p.value}`
  if (/Android TV/i.test(s)) return 'Android TV'
  if (/Android/i.test(s)) return 'Android'
  if (/iPhone|iOS/i.test(s)) return 'iPhone'
  if (/Mac|Darwin/i.test(s)) return 'Mac'
  if (/Windows|HillsLite/i.test(s)) return 'Windows'
  return ''
}
const uaMode = ref(cfg.userAgent && !uaPresets.value.some(p => p.value === cfg.userAgent) ? '__custom' : cfg.userAgent)
if (!cfg.deviceName && cfg.userAgent) cfg.deviceName = presetDeviceName(uaPresets.value.find(p => p.value === cfg.userAgent))
watch(uaMode, v => {
  if (v === '__custom') return
  cfg.userAgent = v
  // 选预设自动带设备名；跟随全局则清空设备名一起跟随
  cfg.deviceName = v ? presetDeviceName(uaPresets.value.find(p => p.value === v)) : ''
})

const cmdMode = ref(form.startCommand && form.startCommand !== '/start' && !form.startCommand.includes('{aiInput') ? 'custom' : 'default')
const aiCaptcha = ref((form.startCommand || '').includes('{aiInput'))
const captchaLen = ref(Number((form.startCommand.match(/\{aiInput:(\d+)\}/) || [])[1]) || null)
const btnMode = ref(form.checkinButton?.startsWith('{aiBtn') ? 'ai' : form.checkinButton === '{anyBtn}' ? 'any'
  : form.checkinButton && form.checkinButton !== '签到' ? 'custom' : 'default')
const customBtn = ref(btnMode.value === 'custom' ? form.checkinButton : '')
const aiPrompt = ref((form.checkinButton?.match(/^\{aiBtn:?(.*?)\}$/) || [])[1] || '')
const runEveryText = ref(form.runEveryDaysMax ? `${form.runEveryDays}-${form.runEveryDaysMax}` : String(form.runEveryDays || 1))

function build() {
  if (!form.name.trim()) throw new Error('请填写名称')
  if (!props.isTemplate && !isValidWindow(Number(form.scheduleWindowStart), Number(form.scheduleWindowEnd))) {
    throw new Error('时间窗无效：开始时间必须早于结束时间（0000–2359，结束时间最大 2400，且分钟位须小于 60）')
  }
  const out = { ...form }
  // 启动命令
  let cmd = cmdMode.value === 'custom' ? (form.startCommand || '/start').replace(/\s*\{aiInput:?\d*\}/g, '') : '/start'
  if (aiCaptcha.value && form.jobType === 'checkin') cmd += captchaLen.value ? ` {aiInput:${captchaLen.value}}` : ' {aiInput}'
  out.startCommand = cmd
  // 签到按钮
  out.checkinButton = btnMode.value === 'ai' ? (aiPrompt.value ? `{aiBtn:${aiPrompt.value}}` : '{aiBtn}')
    : btnMode.value === 'any' ? '{anyBtn}'
    : btnMode.value === 'custom' ? customBtn.value : '签到'
  // 周期
  const m = String(runEveryText.value).match(/^(\d+)(?:\s*-\s*(\d+))?$/)
  if (m) { out.runEveryDays = Number(m[1]); out.runEveryDaysMax = m[2] ? Number(m[2]) : null }
  // config
  const c = { ...cfg0 }
  if (form.jobType === 'checkin') {
    Object.assign(c, { successContains: cfg.successContains, failContains: cfg.failContains, cfChallenge: cfg.cfChallenge, proxyId: cfg.proxyId })
  } else if (form.jobType === 'embywatch') {
    const accs = embyAccounts.value.filter(a => a.username.trim())
    if (accs.some(a => !a.password)) throw new Error('Emby 账号密码不完整')
    const names = accs.map(a => a.username)
    if (new Set(names).size !== names.length) throw new Error('Emby 账号用户名重复')
    const primary = normUrl(form.botUsername)
    if (!/^https?:\/\//i.test(primary)) throw new Error('Emby 主线路地址必须以 http:// 或 https:// 开头')
    const backups = []
    for (const u of backupRoutes.value.map(normUrl).filter(Boolean)) {
      if (!/^https?:\/\//i.test(u)) throw new Error(`备用线路地址必须以 http:// 或 https:// 开头：${u}`)
      if (u.toLowerCase() === primary.toLowerCase() || backups.some(b => b.toLowerCase() === u.toLowerCase())) continue
      backups.push(u)
    }
    form.botUsername = primary
    if (backups.length) c.serverUrls = [primary, ...backups]
    else delete c.serverUrls
    Object.assign(c, {
      accounts: accs, username: accs[0]?.username || '', password: accs[0]?.password || '',
      playDuration: cfg.playDuration, ...(cfg.userAgent?.trim() ? { userAgent: cfg.userAgent.trim() } : {}), ...(cfg.deviceName?.trim() ? { deviceName: cfg.deviceName.trim() } : {}), library: cfg.library,
      proxyId: cfg.proxyId, markWatched: cfg.markWatched, verifyPlayable: cfg.verifyPlayable,
      sequencePlay: cfg.sequencePlay, realWatch: cfg.realWatch
    })
  } else if (form.jobType === 'custom') {
    try { c.actions = JSON.parse(actionsText.value || '[]') } catch { throw new Error('动作流 JSON 格式错误') }
  } else if (form.jobType === 'autoreg') {
    if (!cfg.groupId || !cfg.signupUsername) throw new Error('监听群组和注册用户名必填')
    if (!cfg.codePrefix && !cfg.codeRegex) throw new Error('注册码前缀与正则至少填一项')
    Object.assign(c, { groupId: cfg.groupId, codePrefix: cfg.codePrefix, codeRegex: cfg.codeRegex,
      signupUsername: cfg.signupUsername, registerButton: cfg.registerButton,
      listenMinutes: cfg.listenMinutes, clickAfterCode: cfg.clickAfterCode })
  }
  if (form.jobType === 'embywatch') { out.accountId = null; if (!cfg.userAgent?.trim()) delete c.userAgent; if (!cfg.deviceName?.trim()) delete c.deviceName } // 保号不需要 TG 账号；空 UA/设备名=跟随全局，不写字段
  out.config = c
  if (props.isTemplate) delete out.accountId
  delete out.id
  return out
}
defineExpose({ build, form })
</script>
