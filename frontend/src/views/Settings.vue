<template>
  <div class="space-y-4">
    <!-- 更多功能入口（原侧边栏的 TG账号/TG消息/模板/帮助移到这里） -->
    <section class="card p-5">
      <h3 class="text-[16px] font-black tracking-tight text-white">🧭 更多功能</h3>
      <p class="text-[12px] text-slate-400 mt-1">TG 账号、TG 消息、任务模板和帮助指南从这里进</p>
      <div class="mt-4 grid grid-cols-2 xl:grid-cols-4 gap-3">
        <button class="rounded-2xl border border-sky-400/30 bg-sky-500/[.08] p-4 text-left min-h-[92px] hover:brightness-125 transition" @click="store.tab = 'accounts'">
          <p class="text-[22px] leading-none">👤</p>
          <p class="mt-2 text-[15px] font-black text-white">TG 账号</p>
          <p class="text-[12px] text-slate-400 mt-0.5">{{ store.accounts.length }} 个账号 · 登录与会话管理</p>
        </button>
        <button class="rounded-2xl border border-indigo-400/30 bg-indigo-500/[.08] p-4 text-left min-h-[92px] hover:brightness-125 transition" @click="store.tab = 'messenger'">
          <p class="text-[22px] leading-none">💬</p>
          <p class="mt-2 text-[15px] font-black text-white">TG 消息</p>
          <p class="text-[12px] text-slate-400 mt-0.5">会话消息收发</p>
        </button>
        <button class="rounded-2xl border border-emerald-400/30 bg-emerald-500/[.08] p-4 text-left min-h-[92px] hover:brightness-125 transition" @click="store.tab = 'templates'">
          <p class="text-[22px] leading-none">🧩</p>
          <p class="mt-2 text-[15px] font-black text-white">任务模板</p>
          <p class="text-[12px] text-slate-400 mt-0.5">{{ store.templates.length }} 个模板 · 分发与复用</p>
        </button>
        <button class="rounded-2xl border border-amber-400/30 bg-amber-500/[.08] p-4 text-left min-h-[92px] hover:brightness-125 transition" @click="store.tab = 'help'">
          <p class="text-[22px] leading-none">❓</p>
          <p class="mt-2 text-[15px] font-black text-white">帮助指南</p>
          <p class="text-[12px] text-slate-400 mt-0.5">使用流程与防封说明</p>
        </button>
      </div>
    </section>
    <div class="card p-2 flex gap-1 overflow-x-auto">
      <button v-for="t in subtabs" :key="t.key" class="chip" :class="{ 'chip-active': sub === t.key }" @click="sub = t.key">{{ t.label }}</button>
    </div>

    <!-- 调度与基础 -->
    <template v-if="sub === 'general'">
      <div class="card p-5 space-y-4">
        <h3 class="font-bold text-slate-900">系统调度默认规则</h3>
        <div class="grid sm:grid-cols-2 gap-4">
          <div><label class="label">默认时区</label>
            <select v-model="s.default_timezone" class="input">
              <option value="Asia/Shanghai">Asia/Shanghai 北京时间 UTC+8</option>
              <option value="UTC">UTC</option>
              <option value="Australia/Sydney">Australia/Sydney</option>
            </select></div>
          <div><label class="label">默认最大重试次数</label><input v-model="s.default_max_retry" type="number" class="input" /></div>
          <div><label class="label">任务错峰最小间隔（分钟）</label><input v-model="s.schedule_min_gap_minutes" type="number" class="input" />
            <p class="text-[11px] text-slate-400 mt-1">自动错开各任务运行，避免并发。</p></div>
          <div><label class="label">日志自动保留天数</label><input v-model="s.log_retention_days" type="number" class="input" /></div>
        </div>
        <label class="flex items-center gap-2 min-h-[40px] text-[13px] cursor-pointer"><input type="checkbox" v-model="boolDaily" class="w-4 h-4 accent-blue-600" /> 每天仅运行一次</label>
        <label class="flex items-center gap-2 min-h-[40px] text-[13px] cursor-pointer"><input type="checkbox" v-model="boolDisplay" class="w-4 h-4 accent-blue-600" /> 以「Bemby 账户名 - TG 账号名」双重显示账户</label>
        <button class="btn-primary" :disabled="saving" @click="saveSettings(['default_timezone','default_max_retry','schedule_min_gap_minutes','log_retention_days','check_daily_run','account_display_with_tg_name'])">保存调度规则</button>
      </div>

      <details class="card p-5">
        <summary class="font-bold text-slate-900 cursor-pointer min-h-[40px] flex items-center">内存运行监视 (RSS Watermark)</summary>
        <div class="grid grid-cols-2 xl:grid-cols-4 gap-3 mt-3 text-center">
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ watermark.current?.rssMb ?? memory?.current?.rssMb ?? '—' }} MB</p><p class="text-[11px] text-slate-500">当前常驻内存 RSS</p></div>
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ watermark.peak?.rssMb ?? memory?.peak?.rssMb ?? '—' }} MB</p><p class="text-[11px] text-slate-500">本次启动峰值</p></div>
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ memory?.current?.heapUsedMb ?? '—' }} MB</p><p class="text-[11px] text-slate-500">JS 堆已用</p></div>
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ memory?.current?.externalMb ?? '—' }} MB</p><p class="text-[11px] text-slate-500">外部内存（缓冲区）</p></div>
        </div>
        <button class="btn-ghost mt-3" @click="loadMemory">刷新内存</button>
      </details>

      <div class="card p-5">
        <h3 class="font-bold text-slate-900">全量系统配置加密备份与还原</h3>
        <p class="text-[13px] text-slate-500 mt-1">备份包含账号 Session 与密钥，必须加密导出；恢复支持合并与全量替换。</p>
        <div class="flex flex-wrap gap-2 mt-4">
          <button class="btn-primary" @click="openBackup('export')">导出全量加密备份</button>
          <button class="btn-ghost" @click="openBackup('import')">恢复 / 导入备份</button>
        </div>
      </div>
    </template>

    <!-- TG 凭据与通知 -->
    <template v-if="sub === 'telegram'">
      <div class="card p-5 space-y-4">
        <h3 class="font-bold text-slate-900">Telegram 全局默认 API 凭据</h3>
        <div class="grid sm:grid-cols-2 gap-4">
          <div><label class="label">默认 API ID</label><input v-model="s.default_tg_api_id" class="input font-mono" /></div>
          <div><label class="label">默认 API Hash（已安全掩码）</label><input v-model="s.default_tg_api_hash" class="input font-mono" /></div>
        </div>
        <div class="flex gap-2">
          <button class="btn-primary" :disabled="saving" @click="saveSettings(['default_tg_api_id','default_tg_api_hash'])">保存凭据</button>
          <button class="btn-ghost !text-rose-600" @click="clearCredentials">清除凭据</button>
        </div>
      </div>
      <div class="card p-5 space-y-4">
        <h3 class="font-bold text-slate-900">Telegram 机器人通知推送</h3>
        <p v-if="s.notify_bot_token_masked" class="text-[13px] text-slate-500">当前已绑定机器人 Token：<span class="font-mono">{{ s.notify_bot_token_masked }}</span></p>
        <div><label class="label">通知机器人 Token（已自动脱敏，留空不改）</label><input v-model="notifyToken" class="input font-mono" placeholder="123456:ABC-DEF..." /></div>
        <div>
          <label class="label">通知接收目标 Chat ID</label>
          <div class="flex gap-2">
            <input v-model="s.notify_bot_target" class="input font-mono flex-1" />
            <button class="btn-ghost shrink-0" @click="openChats">查找会话 ID</button>
          </div>
          <p class="text-[11px] text-slate-400 mt-1">先给通知机器人发一条消息，再点「查找会话 ID」选择目标。多个目标用逗号分隔。</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button class="btn-primary" :disabled="saving" @click="saveNotify">保存通知设置</button>
          <button class="btn-ghost" @click="testNotify">发送测试推送</button>
        </div>
      </div>
    </template>

    <!-- Emby -->
    <template v-if="sub === 'emby'">
      <div class="card p-5 space-y-4">
        <h3 class="font-bold text-slate-900">Emby 观影默认配置</h3>
        <div class="grid sm:grid-cols-2 gap-4">
          <div><label class="label">默认播放时长（秒）</label><input v-model="s.default_play_duration" type="number" class="input" /></div>
          <div><label class="label">默认模拟设备名称</label><input v-model="s.default_device_name" class="input" /></div>
          <div class="sm:col-span-2"><label class="label">默认 User-Agent</label><input v-model="s.default_ua" class="input font-mono" />
            <p class="text-[11px] mt-1" :class="globalUaStatus.auto ? 'text-emerald-600' : 'text-amber-600'">{{ globalUaStatus.text }}</p></div>
        </div>
        <button class="btn-primary" :disabled="saving" @click="saveSettings(['default_play_duration','default_device_name','default_ua'])">保存 Emby 设置</button>
      </div>
      <div class="card p-5">
        <div class="flex items-center gap-2">
          <h3 class="font-bold text-slate-900 flex-1">User-Agent 客户端预设池</h3>
          <button class="btn-ghost" @click="addPreset">+ 添加预设</button>
        </div>
        <div class="mt-3 divide-y divide-slate-100">
          <div v-for="(p, i) in uaPresets" :key="i" class="py-3 flex flex-wrap items-center gap-2 min-h-[40px]">
            <b class="text-[13px]">{{ p.name }}</b>
            <span class="font-mono text-[11px] text-slate-400 flex-1 min-w-[160px] break-all">{{ p.value }}<span v-if="presetDeviceName(p)"> · 设备 {{ presetDeviceName(p) }}</span></span>
            <button class="btn-ghost" @click="usePreset(p)">选用</button>
            <button class="btn-ghost" @click="editPreset(i)">编辑</button>
            <button class="btn-ghost !text-rose-600" @click="removePreset(i)">删除</button>
          </div>
          <p v-if="!uaPresets.length" class="py-6 text-center text-[13px] text-slate-400">暂无预设</p>
        </div>
      </div>
    </template>

    <!-- AI -->
    <template v-if="sub === 'ai'">
      <div class="card p-5 space-y-4">
        <h3 class="font-bold text-slate-900">AI 全局默认模型与故障转移</h3>
        <div><label class="label">默认主选识别模型</label>
          <select v-model="s.ai_default_model_id" class="input">
            <option value="">— 请选择默认模型 —</option>
            <optgroup v-for="sup in store.aiSuppliers" :key="sup.id" :label="sup.name">
              <option v-for="m in sup.models || []" :key="m.id" :value="String(m.id)">{{ m.model_id }}{{ m.label ? ` (${m.label})` : '' }}</option>
            </optgroup>
          </select></div>
        <label class="flex items-center gap-2 min-h-[40px] text-[13px] cursor-pointer">
          <input type="checkbox" v-model="boolAiFallback" class="w-4 h-4 accent-blue-600" /> API 报错自动故障转移
        </label>
        <button class="btn-primary" :disabled="saving" @click="saveSettings(['ai_default_model_id','ai_fallback_enabled'])">保存默认模型与容灾规则</button>
      </div>
      <div class="card p-5">
        <div class="flex items-center gap-2">
          <h3 class="font-bold text-slate-900 flex-1">已配置的 AI 服务商列表 ({{ store.aiSuppliers.length }})</h3>
          <button class="btn-primary" @click="openSupplier()">+ 添加 AI 服务商</button>
        </div>
        <div class="mt-4 space-y-4">
          <div v-for="sup in store.aiSuppliers" :key="sup.id" class="rounded-2xl border border-slate-100 bg-slate-50/60 p-4">
            <div class="flex flex-wrap items-center gap-2">
              <b class="text-[14px]">{{ sup.name }}</b>
              <span class="badge bg-emerald-50 text-emerald-700 border-emerald-200">就绪</span>
              <span class="font-mono text-[11px] text-slate-400 break-all">{{ sup.base_url }}</span>
              <span class="flex-1"></span>
              <button class="btn-ghost" @click="openSupplier(sup)">编辑</button>
              <button class="btn-ghost !text-rose-600" @click="removeSupplier(sup)">删除服务商</button>
            </div>
            <p class="text-[12px] text-slate-500 mt-1">API 密钥 <span class="font-mono">{{ sup.api_key || '未配置' }}</span> · 超时上限 {{ sup.timeout_ms }}ms</p>
            <div class="flex items-center justify-between gap-2 mt-3 mb-1.5">
              <p class="label !mb-0">模型库 ({{ (sup.models || []).length }})</p>
              <button class="btn-ghost !min-h-[34px] !px-3 !text-[12px]" :disabled="fetchingModelsFor === sup.id" @click="fetchModelsForSupplier(sup)">
                {{ fetchingModelsFor === sup.id ? '拉取中…' : '🔄 获取模型' }}
              </button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <span v-for="m in sup.models || []" :key="m.id" class="badge bg-white text-slate-700 border-slate-200 !py-1.5">
                {{ m.model_id }}
                <button class="text-rose-500 ml-1 min-w-[24px] min-h-[24px]" title="删除模型" @click="removeModel(sup, m)">✕</button>
              </span>
            </div>
            <div class="flex gap-2 mt-3">
              <input v-model="newModel[sup.id]" class="input flex-1 font-mono" placeholder="模型 ID（或点右上角「获取模型」自动拉取）" />
              <button class="btn-ghost shrink-0" @click="addModel(sup)">+ 添加</button>
            </div>
          </div>
          <p v-if="!store.aiSuppliers.length" class="py-6 text-center text-[13px] text-slate-400">暂无 AI 服务商，添加后可用于验证码/按钮识别。</p>
        </div>
      </div>
    </template>

    <!-- CF 浏览器 -->
    <template v-if="sub === 'cf'">
      <div class="card p-5 space-y-3">
        <h3 class="font-bold text-slate-900">CloakBrowser 运行状态</h3>
        <p class="text-[13px] text-slate-600">求解器内核：{{ s.cf_chromium_installed === 'true' || s.cf_chromium_version ? '已安装运行' : '未安装' }}
          <span v-if="s.cf_chromium_version" class="font-mono text-[12px]">v{{ s.cf_chromium_version }}</span></p>
        <p class="text-[13px] text-slate-600">中文字体 Noto CJK：{{ s.cf_fonts_installed === 'true' ? '已就位 ✓' : '未就位' }} · 保留配置目录数：{{ s.cf_profile_count ?? '—' }}</p>
        <div class="flex flex-wrap gap-2">
          <button class="btn-primary" :disabled="cfInstalling" @click="cfInstall">{{ cfInstalling ? '安装中…（约200MB，请勿关闭页面）' : (s.cf_chromium_installed === 'true' || s.cf_chromium_version ? '重新安装浏览器' : '安装浏览器') }}</button>
          <button class="btn-ghost" :disabled="cfTesting || cfInstalling" @click="cfTest">{{ cfTesting ? '自检中…' : '浏览器自检' }}</button>
          <button class="btn-ghost" :disabled="cfInstalling" @click="cfClear">清除浏览器配置缓存</button>
          <button v-if="s.cf_chromium_installed === 'true' || s.cf_chromium_version" class="btn-ghost !text-rose-600" :disabled="cfUninstalling || cfInstalling" @click="cfUninstall">{{ cfUninstalling ? '卸载中…' : '卸载浏览器' }}</button>
        </div>
        <pre v-if="cfResult" class="text-[12px] bg-slate-50 border border-slate-100 rounded-2xl p-3 overflow-x-auto whitespace-pre-wrap break-words">{{ cfResult }}</pre>
      </div>
      <div class="card p-5 space-y-4">
        <h3 class="font-bold text-slate-900">高级：浏览器时间与上限调优</h3>
        <div class="grid sm:grid-cols-3 gap-4">
          <div><label class="label">单操作总耗时上限（毫秒）</label><input v-model.number="cfTuning.budgetMs" type="number" class="input" /></div>
          <div><label class="label">页面打开超时（毫秒）</label><input v-model.number="cfTuning.navTimeoutMs" type="number" class="input" /></div>
          <div><label class="label">人机验证求解上限（毫秒）</label><input v-model.number="cfTuning.challengeTimeoutMs" type="number" class="input" /></div>
        </div>
        <button class="btn-primary" :disabled="saving" @click="saveCfTuning">保存调优参数</button>
      </div>
      <div class="card p-5">
        <h3 class="font-bold text-slate-900">进程内存监控 (Node.js Runtime 指标)</h3>
        <div v-if="memory" class="grid grid-cols-2 xl:grid-cols-4 gap-3 mt-3 text-center">
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ memory.current?.rssMb }} MB</p><p class="text-[11px] text-slate-500">物理占用 RSS</p></div>
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ memory.peak?.rssMb ?? '—' }} MB</p><p class="text-[11px] text-slate-500">启动峰值</p></div>
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ memory.current?.heapUsedMb }} MB</p><p class="text-[11px] text-slate-500">JS 堆内存</p></div>
          <div class="rounded-2xl bg-slate-50 py-3"><p class="text-lg font-bold">{{ memory.limitMb ?? '—' }} MB</p><p class="text-[11px] text-slate-500">系统可用上限</p></div>
        </div>
        <p v-else class="text-[13px] text-slate-400 mt-2">点击『刷新内存』实时查看运行态指标</p>
        <button class="btn-ghost mt-3" @click="loadMemory">刷新内存</button>
      </div>
    </template>

    <!-- 代理 -->
    <template v-if="sub === 'proxy'">
      <div class="card p-5">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex-1 min-w-[200px]">
            <h3 class="font-bold text-slate-900">代理服务器节点池 (专克 Cloudflare / Emby)</h3>
            <p class="text-[12px] text-slate-500">支持 SOCKS5 / SOCKS4 / HTTP 代理。</p>
          </div>
          <button class="btn-primary" @click="openProxy()">+ 添加代理节点</button>
        </div>
        <div class="mt-3 divide-y divide-slate-100">
          <div v-for="p in proxyList" :key="p.id" class="py-3 flex flex-wrap items-center gap-2 min-h-[40px]">
            <b class="text-[13px]">{{ p.name }}</b>
            <span class="badge bg-emerald-50 text-emerald-700 border-emerald-200">活跃</span>
            <span class="font-mono text-[11px] text-slate-400 flex-1 min-w-[160px] break-all">{{ p.url }}</span>
            <button class="btn-ghost" @click="testProxy(p)">测试连通</button>
            <button class="btn-ghost" @click="openProxy(p)">编辑代理</button>
            <button class="btn-ghost !text-rose-600" @click="removeProxy(p)">删除代理</button>
          </div>
          <p v-if="!proxyList.length" class="py-6 text-center text-[13px] text-slate-400">暂无代理节点</p>
        </div>
      </div>
      <div class="card p-5">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex-1 min-w-[200px]">
            <h3 class="font-bold text-slate-900">从代理服务商订阅导入 (自动化代理池)</h3>
            <p class="text-[12px] text-slate-500">支持 Webshare API 与任意订阅 URL。</p>
          </div>
          <button class="btn-ghost" @click="syncProviders(null)">同步全部服务商</button>
          <button class="btn-primary" @click="openProvider()">+ 添加服务商</button>
        </div>
        <div class="mt-3 divide-y divide-slate-100">
          <div v-for="p in store.proxyProviders" :key="p.id" class="py-3 flex flex-wrap items-center gap-2 min-h-[40px]">
            <b class="text-[13px]">{{ p.name }}</b>
            <span class="badge bg-slate-50 text-slate-600 border-slate-200">{{ p.type === 'webshare' ? 'Webshare API' : '订阅 URL' }}</span>
            <span class="badge" :class="p.enabled === false ? 'bg-slate-50 text-slate-500 border-slate-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'">{{ p.enabled === false ? '已停用' : '已启用' }}</span>
            <span class="flex-1"></span>
            <button class="btn-ghost" @click="syncProviders(p.id)">同步此项</button>
            <button class="btn-ghost" @click="openProvider(p)">编辑</button>
            <button class="btn-ghost !text-rose-600" @click="removeProvider(p)">删除</button>
          </div>
          <p v-if="!store.proxyProviders.length" class="py-6 text-center text-[13px] text-slate-400">暂无代理服务商</p>
        </div>
      </div>
    </template>

    <!-- 弹窗组 -->
    <Modal :open="chatsOpen" title="查找通知会话 ID" @close="chatsOpen = false">
      <p v-if="chatsLoading" class="text-[13px] text-slate-400 py-6 text-center">正在加载最近会话...</p>
      <div v-else class="space-y-2">
        <button v-for="c in chats" :key="c.id" class="w-full text-left px-4 py-3 min-h-[40px] rounded-2xl border border-slate-100 bg-slate-50/60 hover:bg-blue-50 text-[13px]"
          @click="s.notify_bot_target = String(c.id); chatsOpen = false; toast('已填入 Chat ID，记得保存通知设置')">
          <b>{{ c.title || '未知对话' }}</b> <span class="font-mono text-slate-400">{{ c.id }}</span>
        </button>
        <p v-if="!chats.length" class="text-[13px] text-slate-400 py-6 text-center">暂无会话，请先给通知机器人发一条消息。</p>
      </div>
    </Modal>

    <Modal :open="supplierOpen" :title="supplierForm.id ? '编辑 AI 服务商' : '添加 AI 服务商'" @close="supplierOpen = false">
      <div class="space-y-4">
        <div><label class="label">服务商名称 *</label><input v-model="supplierForm.name" class="input" /></div>
        <div><label class="label">Base URL</label><input v-model="supplierForm.base_url" class="input font-mono" placeholder="https://openrouter.ai/api/v1" /></div>
        <div><label class="label">API 密钥（留空或含 * 保留现有）</label><input v-model="supplierForm.api_key" class="input font-mono" /></div>
        <div><label class="label">请求超时上限（毫秒）</label><input v-model.number="supplierForm.timeout_ms" type="number" class="input" /></div>
        <div class="pt-1 border-t border-slate-100">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px] text-slate-400">可自动从上游 /models 拉取并勾选导入</span>
            <button type="button" class="btn-ghost !min-h-[36px] !px-3 !text-[12px] shrink-0" :disabled="formPicker.loading" @click="fetchModelsInForm">
              {{ formPicker.loading ? '拉取中…' : '🔄 获取模型列表' }}
            </button>
          </div>
          <div v-if="formPicker.list.length" class="mt-3 space-y-2 rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
            <div class="flex flex-wrap items-center gap-2">
              <input v-model="formPicker.q" class="input !min-h-[36px] flex-1 min-w-[140px] font-mono !text-[12px]" placeholder="搜索模型 ID…" />
              <button type="button" class="btn-ghost !min-h-[34px] !px-2.5 !text-[11px]" @click="selectAllFiltered(formPicker)">全选筛选</button>
              <button type="button" class="btn-ghost !min-h-[34px] !px-2.5 !text-[11px]" @click="formPicker.selected.clear()">清空</button>
            </div>
            <p class="text-[11px] text-slate-400">共 {{ formPicker.list.length }} 个模型 · 已勾选 {{ formPicker.selected.size }} 个待导入</p>
            <div class="max-h-48 overflow-y-auto space-y-1 pr-1">
              <label v-for="mid in filteredPickerList(formPicker)" :key="mid" class="flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-white cursor-pointer text-[12px]" :class="formPicker.existing.has(mid) ? 'opacity-50 pointer-events-none' : ''">
                <input type="checkbox" class="w-4 h-4 accent-sky-500 shrink-0" :disabled="formPicker.existing.has(mid)" :checked="formPicker.existing.has(mid) || formPicker.selected.has(mid)" @change="togglePickerItem(formPicker, mid)" />
                <span class="font-mono text-slate-200 truncate flex-1">{{ mid }}</span>
                <span v-if="formPicker.existing.has(mid)" class="badge bg-emerald-50 text-emerald-700 border-emerald-200 !text-[10px]">已添加</span>
              </label>
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="supplierOpen = false">取消</button>
        <button class="btn-primary" :disabled="saving" @click="saveSupplier">{{ formPicker.selected.size ? `保存并导入 (${formPicker.selected.size})` : '保存服务商' }}</button>
      </template>
    </Modal>

    <Modal :open="cardPicker.open" :title="`选择要导入的模型 · ${cardPicker.supplierName}`" wide @close="cardPicker.open = false">
      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <input v-model="cardPicker.q" class="input flex-1 min-w-[180px] font-mono" placeholder="输入关键词过滤，如 gpt / glm / flash / vision…" />
          <button type="button" class="btn-ghost !min-h-[38px] !px-3 !text-[12px]" @click="selectAllFiltered(cardPicker)">全选筛选结果</button>
          <button type="button" class="btn-ghost !min-h-[38px] !px-3 !text-[12px]" @click="cardPicker.selected.clear()">清空选择</button>
        </div>
        <p class="text-[12px] text-slate-400">
          上游共返回 <b>{{ cardPicker.list.length }}</b> 个模型 · 已添加 {{ cardPicker.existing.size }} 个 · 当前已选 <b class="text-sky-300">{{ cardPicker.selected.size }}</b> 个
        </p>
        <div v-if="!filteredPickerList(cardPicker).length" class="py-8 text-center text-[13px] text-slate-400">没有匹配的模型</div>
        <div v-else class="max-h-[52dvh] overflow-y-auto divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-slate-50/60">
          <label v-for="mid in filteredPickerList(cardPicker)" :key="mid" class="flex items-center gap-3 px-3.5 py-2.5 hover:bg-white cursor-pointer text-[13px]" :class="cardPicker.existing.has(mid) ? 'opacity-55 pointer-events-none' : ''">
            <input type="checkbox" class="w-4 h-4 accent-sky-500 shrink-0" :disabled="cardPicker.existing.has(mid)" :checked="cardPicker.existing.has(mid) || cardPicker.selected.has(mid)" @change="togglePickerItem(cardPicker, mid)" />
            <span class="font-mono text-slate-200 break-all flex-1">{{ mid }}</span>
            <span v-if="cardPicker.existing.has(mid)" class="badge bg-emerald-50 text-emerald-700 border-emerald-200">已添加</span>
          </label>
        </div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="cardPicker.open = false">取消</button>
        <button class="btn-primary" :disabled="!cardPicker.selected.size || cardPicker.saving" @click="confirmCardImport">
          {{ cardPicker.saving ? '导入中…' : `确认导入 (${cardPicker.selected.size} 个)` }}
        </button>
      </template>
    </Modal>

    <Modal :open="proxyOpen" :title="proxyForm.id ? '编辑代理节点' : '添加代理节点'" @close="proxyOpen = false">
      <div class="space-y-4">
        <div><label class="label">节点名称</label><input v-model="proxyForm.name" class="input" /></div>
        <div><label class="label">代理 URL 地址（http://、socks5://、socks4:// 完整格式）</label>
          <input v-model="proxyForm.url" class="input font-mono" placeholder="socks5://user:pass@host:1080" /></div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="proxyOpen = false">取消</button>
        <button class="btn-primary" :disabled="saving" @click="saveProxy">保存节点</button>
      </template>
    </Modal>

    <Modal :open="providerOpen" :title="providerForm.id ? '编辑代理服务商' : '添加代理服务商'" @close="providerOpen = false">
      <div class="space-y-4">
        <div><label class="label">名称</label><input v-model="providerForm.name" class="input" /></div>
        <div><label class="label">服务商类型</label>
          <select v-model="providerForm.type" class="input">
            <option value="list">列表地址通用订阅 URL</option>
            <option value="webshare">Webshare 官方 API Token</option>
          </select></div>
        <div><label class="label">{{ providerForm.type === 'webshare' ? 'API Token（留空沿用已保存）' : '列表下载地址 URL' }}</label>
          <input v-model="providerForm.url" class="input font-mono" /></div>
        <label class="flex items-center gap-2 min-h-[40px] text-[13px] cursor-pointer">
          <input type="checkbox" v-model="providerForm.enabled" class="w-4 h-4 accent-blue-600" /> 启用此服务商
        </label>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="providerOpen = false">取消</button>
        <button class="btn-primary" :disabled="saving" @click="saveProvider">保存</button>
      </template>
    </Modal>

    <Modal :open="!!backupMode" :title="backupMode === 'export' ? '导出全量加密备份' : '恢复 / 导入备份'" @close="backupMode = null">
      <div v-if="backupMode === 'export'" class="space-y-4">
        <div><label class="label">设置备份加密密码 *</label><PasswordInput v-model="backupSecret" class="input" /></div>
        <p class="text-[13px] text-slate-500">备份包含 Session 与密钥，必须加密。忘记密码将无法恢复。</p>
      </div>
      <div v-else class="space-y-4">
        <div>
          <label class="label">选择备份文件 .json *</label>
          <input type="file" accept=".json" class="input" @change="onBackupFile" />
          <p v-if="backupFileName" class="text-[12px] text-slate-500 mt-1">已选：{{ backupFileName }}</p>
        </div>
        <div><label class="label">备份解密密码</label><PasswordInput v-model="backupSecret" class="input" /></div>
        <label class="flex items-start gap-2 min-h-[40px] text-[13px] cursor-pointer">
          <input type="checkbox" v-model="forceReauth" class="w-4 h-4 mt-0.5 accent-blue-600" />
          <span>导入后强制重新认证所有账号<span class="block text-[11px] text-slate-400">同机恢复可不勾选，保留原 Session。</span></span>
        </label>
        <div class="space-y-2">
          <label class="flex items-start gap-2 min-h-[40px] text-[13px] cursor-pointer">
            <input type="radio" value="merge" v-model="importMode" class="w-4 h-4 mt-0.5 accent-blue-600" />
            <span><b>合并模式（推荐）</b><span class="block text-[11px] text-slate-400">跳过已存在的账号/模板/服务商，只补缺失。</span></span>
          </label>
          <label class="flex items-start gap-2 min-h-[40px] text-[13px] cursor-pointer">
            <input type="radio" value="replace" v-model="importMode" class="w-4 h-4 mt-0.5 accent-blue-600" />
            <span><b>全量覆盖替换</b><span class="block text-[11px] text-slate-400">清空现有数据后导入，不可恢复。</span></span>
          </label>
        </div>
        <div v-if="importMode === 'replace'">
          <label class="label">确认管理员密码 *</label>
          <PasswordInput v-model="confirmPassword" class="input" />
        </div>
      </div>
      <template #footer>
        <button class="btn-ghost" @click="backupMode = null">取消</button>
        <button class="btn-primary" :disabled="saving" @click="doBackup">
          {{ backupMode === 'export' ? '立即生成并下载备份' : '开始导入并恢复' }}
        </button>
      </template>
    </Modal>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue'
import { store, toast, toastError, confirmDialog, loadSettings, loadAll, proxies } from '../store.js'
import { get, post, put, del } from '../api.js'
import Modal from '../components/Modal.vue'
import PasswordInput from '../components/PasswordInput.vue'

const subtabs = [
  { key: 'general', label: '调度与基础' }, { key: 'telegram', label: 'TG 凭据与通知' },
  { key: 'emby', label: 'Emby 播放与 UA' }, { key: 'ai', label: 'AI 服务商与模型' },
  { key: 'cf', label: 'Cloudflare 浏览器' }, { key: 'proxy', label: '网络代理出口' }
]
const sub = ref('general')
const saving = ref(false)
const s = reactive({ ...store.settings })
// store.settings is filled asynchronously (or replaced after a backup import /
// another tab's save); without this the form keeps editing a stale snapshot.
watch(() => store.settings, (v) => { if (v) Object.assign(s, v) })
const notifyToken = ref('')
const memory = ref(null)
const cfTesting = ref(false)
const cfInstalling = ref(false)
const cfUninstalling = ref(false)
const cfResult = ref('')
const chatsOpen = ref(false)
const chatsLoading = ref(false)
const chats = ref([])
const newModel = reactive({})

const boolDaily = computed({ get: () => s.check_daily_run === 'true', set: v => s.check_daily_run = String(v) })
const boolDisplay = computed({ get: () => s.account_display_with_tg_name === 'true', set: v => s.account_display_with_tg_name = String(v) })
const boolAiFallback = computed({ get: () => s.ai_fallback_enabled === 'true', set: v => s.ai_fallback_enabled = String(v) })
const watermark = computed(() => { try { return JSON.parse(s.memory_watermark || '{}') } catch { return {} } })
const uaPresets = computed(() => { try { return JSON.parse(s.ua_presets || '[]') } catch { return [] } })
// 全局 UA 自动更新状态：与后端 uaPresetUpdater 的匹配/来源规则保持一致
const UA_AUTO_SOURCES = [/^Yumilo\b/, /^CapyPlayer\b/, /^SenPlayer \(Mac\/iOS\)/, /^Cuvee \(Android\)/, /^Cuvee \(Windows\)/]
function uaPlatform(str) {
  const v = String(str || '')
  if (/Android\s*TV/i.test(v)) return 'android-tv'
  if (/CFNetwork|Darwin|iPhone|iPad|iOS|Mac/i.test(v)) return 'apple'
  if (/Android/i.test(v)) return 'android'
  if (/Windows/i.test(v)) return 'windows'
  return null
}
const globalUaStatus = computed(() => {
  const ua = String(s.default_ua || '').trim()
  const m = ua.match(/^([A-Za-z][A-Za-z0-9]*)\/([0-9][0-9A-Za-z.\-]*)/)
  if (!m) return { auto: false, text: '当前全局 UA 无法识别播放器，不会自动更新；没单独设置 UA 的保号任务都走这个全局。' }
  const candidates = uaPresets.value.filter(p => {
    const pm = String(p.value || '').match(/^([A-Za-z][A-Za-z0-9]*)\//)
    return pm && pm[1] === m[1]
  })
  let preset = null
  if (candidates.length === 1) preset = candidates[0]
  else if (candidates.length > 1) {
    const plat = uaPlatform(ua)
    preset = plat ? candidates.find(p => uaPlatform(`${p.name} ${p.value}`) === plat) : null
  }
  if (!preset) return { auto: false, text: '当前全局 UA 对不上任何预设，不会自动更新；没单独设置 UA 的保号任务都走这个全局。' }
  if (UA_AUTO_SOURCES.some(re => re.test(preset.name || ''))) {
    return { auto: true, text: `当前全局跟随预设「${preset.name}」，可自动更新：每周查到新版会同步全局 UA 和设备名，没单独设置 UA 的保号任务自动用新版。` }
  }
  return { auto: false, text: `当前全局跟随预设「${preset.name}」，暂无自动查版来源，不会自动更新；手动把预设池改到新版后，下次每周检查会同步全局 UA 和设备名。` }
})
const proxyList = computed(() => proxies())
const cfTuning = reactive({ budgetMs: 300000, navTimeoutMs: 45000, challengeTimeoutMs: 45000 })
try { Object.assign(cfTuning, JSON.parse(s.cf_tuning || '{}')) } catch {}

async function saveSettings(keys) {
  saving.value = true
  try {
    const body = {}
    for (const k of keys) body[k] = s[k] ?? ''
    store.settings = await put('/settings', body)
    Object.assign(s, store.settings)
    toast('设置已保存')
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function clearCredentials() {
  if (!await confirmDialog({ title: '清除凭据', danger: true, confirmText: '确认清除', message: '确定清除全局默认 TG API 凭据？' })) return
  s.default_tg_api_id = ''; s.default_tg_api_hash = ''
  await saveSettings(['default_tg_api_id', 'default_tg_api_hash'])
}
async function saveNotify() {
  saving.value = true
  try {
    const body = { notify_bot_target: s.notify_bot_target || '' }
    if (notifyToken.value.trim()) body.notify_bot_token = notifyToken.value.trim()
    store.settings = await put('/settings', body)
    Object.assign(s, store.settings)
    notifyToken.value = ''
    toast('通知设置已保存')
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function testNotify() {
  try { await post('/settings/notify/bot/test', {}); toast('测试推送已发送') }
  catch (e) { toastError(e, '测试推送失败') }
}
async function openChats() {
  chatsOpen.value = true; chatsLoading.value = true
  try {
    const q = notifyToken.value.trim() ? `?token=${encodeURIComponent(notifyToken.value.trim())}` : ''
    const r = await get(`/settings/notify/bot/chats${q}`)
    chats.value = r.chats || []
  } catch (e) { toastError(e, '查找会话失败'); chats.value = [] }
  finally { chatsLoading.value = false }
}
async function loadMemory() {
  try { memory.value = await get('/status/memory') } catch (e) { toastError(e) }
}
// UA 预设
async function savePresets(list) {
  s.ua_presets = JSON.stringify(list)
  await saveSettings(['ua_presets'])
}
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
function usePreset(p) {
  s.default_ua = p.value
  const dn = presetDeviceName(p)
  if (dn) s.default_device_name = dn
  toast(dn ? `已选用该预设，设备名同步为 ${dn}，记得保存 Emby 设置` : '已选用该预设，记得保存 Emby 设置')
}
function addPreset() {
  const name = prompt('预设名称'); if (!name) return
  const value = prompt('User-Agent 字符串'); if (!value) return
  const deviceName = prompt('设备名称（报给 Emby 后台，如 Windows / Android / iPhone）', presetDeviceName({ name, value })) || ''
  savePresets([...uaPresets.value, { name, value, ...(deviceName.trim() ? { deviceName: deviceName.trim() } : {}) }])
}
function editPreset(i) {
  const p = uaPresets.value[i]
  const name = prompt('预设名称', p.name); if (!name) return
  const value = prompt('User-Agent 字符串', p.value); if (!value) return
  const deviceName = prompt('设备名称（报给 Emby 后台，如 Windows / Android / iPhone）', presetDeviceName(p)) || ''
  const list = [...uaPresets.value]; list[i] = { name, value, ...(deviceName.trim() ? { deviceName: deviceName.trim() } : {}) }
  savePresets(list)
}
async function removePreset(i) {
  if (!confirm('删除该 UA 预设？')) return
  savePresets(uaPresets.value.filter((_, x) => x !== i))
}
// AI 服务商
const supplierOpen = ref(false)
const supplierForm = reactive({ id: null, name: '', base_url: '', api_key: '', timeout_ms: 25000 })
const fetchingModelsFor = ref(null)
function createPickerState() {
  return reactive({ open: false, loading: false, saving: false, supplierId: null, supplierName: '', q: '', list: [], existing: new Set(), selected: new Set() })
}
const cardPicker = createPickerState()
const formPicker = createPickerState()
function resetPicker(p, sup = null) {
  p.q = ''
  p.list = []
  p.selected.clear()
  p.existing = new Set((sup?.models || []).map(m => m.model_id))
  p.supplierId = sup?.id ?? null
  p.supplierName = sup?.name ?? ''
}
function filteredPickerList(p) {
  const kw = p.q.trim().toLowerCase()
  return kw ? p.list.filter(id => id.toLowerCase().includes(kw)) : p.list
}
function togglePickerItem(p, mid) {
  if (p.existing.has(mid)) return
  if (p.selected.has(mid)) p.selected.delete(mid)
  else p.selected.add(mid)
}
function selectAllFiltered(p) {
  for (const mid of filteredPickerList(p)) {
    if (!p.existing.has(mid)) p.selected.add(mid)
  }
}
function openSupplier(sup) {
  Object.assign(supplierForm, sup
    ? { id: sup.id, name: sup.name, base_url: sup.base_url, api_key: '', timeout_ms: sup.timeout_ms }
    : { id: null, name: '', base_url: '', api_key: '', timeout_ms: 25000 })
  resetPicker(formPicker, sup)
  supplierOpen.value = true
}
async function fetchModelsInForm() {
  if (!supplierForm.base_url.trim()) return toast('请先填写 Base URL', 'error')
  formPicker.loading = true
  try {
    const r = await post('/ai-suppliers/fetch-models', {
      id: supplierForm.id,
      base_url: supplierForm.base_url,
      api_key: supplierForm.api_key,
      timeout_ms: supplierForm.timeout_ms,
    })
    formPicker.list = r.models || []
    formPicker.selected.clear()
    if (!formPicker.list.length) toast('接口连通，但未返回可用模型', 'error')
    else toast(`成功获取 ${formPicker.list.length} 个模型，请勾选导入`)
  } catch (e) { toastError(e, '拉取模型失败') } finally { formPicker.loading = false }
}
async function fetchModelsForSupplier(sup) {
  fetchingModelsFor.value = sup.id
  try {
    const r = await post(`/ai-suppliers/${sup.id}/fetch-models`, {})
    resetPicker(cardPicker, sup)
    cardPicker.list = r.models || []
    if (!cardPicker.list.length) return toast('接口连通，但未返回可用模型', 'error')
    cardPicker.open = true
  } catch (e) { toastError(e, '拉取模型失败') } finally { fetchingModelsFor.value = null }
}
async function confirmCardImport() {
  if (!cardPicker.supplierId || !cardPicker.selected.size) return
  cardPicker.saving = true
  try {
    const r = await post(`/ai-suppliers/${cardPicker.supplierId}/models/batch`, { model_ids: [...cardPicker.selected] })
    cardPicker.open = false
    store.aiSuppliers = await get('/ai-suppliers')
    toast(`已导入 ${r.added ?? 0} 个模型`)
  } catch (e) { toastError(e, '导入失败') } finally { cardPicker.saving = false }
}
async function saveSupplier() {
  saving.value = true
  try {
    const picked = [...formPicker.selected]
    const body = { name: supplierForm.name, base_url: supplierForm.base_url, timeout_ms: supplierForm.timeout_ms }
    if (supplierForm.api_key) body.api_key = supplierForm.api_key
    if (supplierForm.id) {
      await put(`/ai-suppliers/${supplierForm.id}`, body)
      if (picked.length) await post(`/ai-suppliers/${supplierForm.id}/models/batch`, { model_ids: picked })
    } else {
      if (picked.length) body.models = picked
      await post('/ai-suppliers', body)
    }
    supplierOpen.value = false
    store.aiSuppliers = await get('/ai-suppliers')
    toast(picked.length ? `服务商已保存，已导入 ${picked.length} 个模型` : '服务商已保存')
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function removeSupplier(sup) {
  if (!await confirmDialog({ title: '删除 AI 服务商', danger: true, confirmText: '确认删除', message: `确定删除「${sup.name}」及其全部模型？` })) return
  try { await del(`/ai-suppliers/${sup.id}`); store.aiSuppliers = await get('/ai-suppliers'); toast('已删除') }
  catch (e) { toastError(e) }
}
async function addModel(sup) {
  const model_id = (newModel[sup.id] || '').trim()
  if (!model_id) return
  try {
    await post(`/ai-suppliers/${sup.id}/models`, { model_id })
    newModel[sup.id] = ''
    store.aiSuppliers = await get('/ai-suppliers')
    toast('模型已添加')
  } catch (e) { toastError(e, '添加失败') }
}
async function removeModel(sup, m) {
  try { await del(`/ai-suppliers/${sup.id}/models/${m.id}`); store.aiSuppliers = await get('/ai-suppliers') }
  catch (e) { toastError(e) }
}
// CF
async function cfInstall() {
  const installed = s.cf_chromium_installed === 'true' || !!s.cf_chromium_version
  if (!await confirmDialog({ title: installed ? '重新安装浏览器' : '安装浏览器', confirmText: '开始安装', message: '将下载 CloakBrowser 浏览器（约 200MB）和中文字体，耗时较长，请勿关闭页面。' })) return
  cfInstalling.value = true; cfResult.value = '正在下载安装浏览器，请稍候…'
  try {
    const r = await post('/settings/cf-solver/install', installed ? { force: true } : {})
    cfResult.value = r.message || (r.ok ? `安装完成${r.version ? '，版本 v' + r.version : ''}` : '安装未完成，请查看下方输出') + (r.output ? '\n' + r.output : '')
    toast(r.ok ? '浏览器安装完成' : '浏览器安装未完成', r.ok ? 'success' : 'error')
  } catch (e) { cfResult.value = ''; toastError(e, '安装失败') }
  finally { cfInstalling.value = false; await loadSettings(); Object.assign(s, store.settings) }
}
async function cfUninstall() {
  if (!await confirmDialog({ title: '卸载浏览器', danger: true, confirmText: '确认卸载', message: '确定删除已下载的 CloakBrowser 浏览器（约 200MB）？之后需要重新安装才能过人机验证。' })) return
  cfUninstalling.value = true
  try {
    const r = await post('/settings/cf-solver/uninstall', {})
    cfResult.value = `已卸载，删除 ${r.removed ?? ''} 个浏览器构建`
    toast('浏览器已卸载')
  } catch (e) { toastError(e, '卸载失败') }
  finally { cfUninstalling.value = false; await loadSettings(); Object.assign(s, store.settings) }
}
async function cfTest() {
  cfTesting.value = true; cfResult.value = ''
  try {
    await post('/settings/cf-solver/test', {})
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 3000))
      const r = await get('/settings/cf-solver/test')
      if (!r.running) {
        cfResult.value = r.builds?.length
          ? r.builds.map(b => `${b.ok ? '✓' : '✗'} ${b.tier || ''} ${b.version || ''} 出口:${b.exitCountry || '—'} ${(b.warnings || []).join(' ')} ${b.error || ''}`).join('\n')
          : (r.error || '自检完成')
        toast(r.ok ? '浏览器自检通过' : '浏览器自检未通过', r.ok ? 'success' : 'error')
        break
      }
    }
  } catch (e) { toastError(e, '自检失败') } finally { cfTesting.value = false }
}
async function cfClear() {
  if (!await confirmDialog({ title: '清除浏览器配置缓存', danger: true, confirmText: '确认清除', message: '确定删除全部浏览器 profile（cookie/缓存）？' })) return
  try { const r = await post('/settings/cf-solver/clear-profiles', {}); toast(`已清除 ${r.removed ?? ''} 个配置目录`); await loadSettings(); Object.assign(s, store.settings) }
  catch (e) { toastError(e) }
}
async function saveCfTuning() {
  saving.value = true
  try {
    store.settings = await put('/settings', { cf_tuning: JSON.stringify(cfTuning) })
    Object.assign(s, store.settings)
    toast('调优参数已保存')
  } catch (e) { toastError(e) } finally { saving.value = false }
}
// 代理节点
const proxyOpen = ref(false)
const proxyForm = reactive({ id: null, name: '', url: '' })
function openProxy(p) {
  Object.assign(proxyForm, p ? { id: p.id, name: p.name, url: p.url } : { id: null, name: '', url: '' })
  proxyOpen.value = true
}
async function saveProxies(list) {
  store.settings = await put('/settings', { proxies: JSON.stringify(list) })
  Object.assign(s, store.settings)
}
async function saveProxy() {
  saving.value = true
  try {
    const list = [...proxyList.value]
    if (proxyForm.id) {
      const i = list.findIndex(p => p.id === proxyForm.id)
      if (i >= 0) list[i] = { ...proxyForm }
    } else {
      list.push({ id: Math.random().toString(36).slice(2, 10), name: proxyForm.name, url: proxyForm.url })
    }
    await saveProxies(list)
    proxyOpen.value = false
    toast('代理节点已保存')
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function removeProxy(p) {
  if (!await confirmDialog({ title: '删除代理节点', danger: true, confirmText: '确认删除', message: `确定删除代理「${p.name}」？` })) return
  try { await saveProxies(proxyList.value.filter(x => x.id !== p.id)); toast('已删除') }
  catch (e) { toastError(e) }
}
async function testProxy(p) {
  try {
    const r = await post('/settings/test-proxy', { url: p.url })
    toast(r.ok ? `代理「${p.name}」连通 ✓` : `代理「${p.name}」不通：${r.error || ''}`, r.ok ? 'success' : 'error')
  } catch (e) { toastError(e, '测试失败') }
}
// 代理服务商
const providerOpen = ref(false)
const providerForm = reactive({ id: null, name: '', type: 'list', url: '', enabled: true })
function openProvider(p) {
  Object.assign(providerForm, p
    ? { id: p.id, name: p.name, type: p.type, url: p.url || '', enabled: p.enabled !== false }
    : { id: null, name: '', type: 'list', url: '', enabled: true })
  providerOpen.value = true
}
async function saveProviders(list) {
  const r = await put('/settings/proxy-providers', { providers: list })
  store.proxyProviders = r.providers || []
}
async function saveProvider() {
  saving.value = true
  try {
    const list = store.proxyProviders.map(p => ({ id: p.id, name: p.name, type: p.type, url: p.url, enabled: p.enabled !== false }))
    const item = { id: providerForm.id || Math.random().toString(36).slice(2, 10), name: providerForm.name, type: providerForm.type, enabled: providerForm.enabled }
    if (providerForm.type === 'webshare') { if (providerForm.url) item.apiKey = providerForm.url }
    else item.url = providerForm.url
    const i = list.findIndex(p => p.id === item.id)
    if (i >= 0) list[i] = { ...list[i], ...item }; else list.push(item)
    await saveProviders(list)
    providerOpen.value = false
    toast('服务商已保存')
  } catch (e) { toastError(e, '保存失败') } finally { saving.value = false }
}
async function removeProvider(p) {
  if (!await confirmDialog({ title: '删除代理服务商', danger: true, confirmText: '确认删除', message: `确定删除服务商「${p.name}」？` })) return
  try {
    await saveProviders(store.proxyProviders.filter(x => x.id !== p.id)
      .map(x => ({ id: x.id, name: x.name, type: x.type, url: x.url, enabled: x.enabled !== false })))
    toast('已删除')
  } catch (e) { toastError(e) }
}
async function syncProviders(providerId) {
  try {
    const r = await post('/settings/proxy-providers/sync', { providerId })
    toast(`同步完成：新增 ${r.added ?? 0}，共 ${r.total ?? 0} 个代理`)
    await loadSettings(); Object.assign(s, store.settings)
  } catch (e) { toastError(e, '同步失败') }
}
// 备份
const backupMode = ref(null)
const backupSecret = ref('')
const backupData = ref(null)
const backupFileName = ref('')
const forceReauth = ref(true)
const importMode = ref('merge')
const confirmPassword = ref('')
function openBackup(mode) {
  backupMode.value = mode
  backupSecret.value = ''; backupData.value = null; backupFileName.value = ''; confirmPassword.value = ''
}
function onBackupFile(e) {
  const f = e.target.files[0]
  if (!f) return
  backupFileName.value = f.name
  f.text().then(t => { try { backupData.value = JSON.parse(t) } catch { toast('备份文件不是有效 JSON', 'error') } })
}
async function doBackup() {
  saving.value = true
  try {
    if (backupMode.value === 'export') {
      if (!backupSecret.value) throw new Error('请设置备份加密密码')
      const data = await post('/data/export', { secret: backupSecret.value })
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `bemby-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      toast('备份已生成并下载')
    } else {
      if (!backupData.value) throw new Error('请先选择备份文件')
      const r = await post('/data/import', {
        data: backupData.value, secret: backupSecret.value || undefined,
        mode: importMode.value, forceReauth: forceReauth.value,
        confirmPassword: importMode.value === 'replace' ? confirmPassword.value : undefined
      })
      toast(`导入完成：账户 ${r.accountsImported ?? 0} / 模板 ${r.templatesImported ?? 0} / 任务 ${r.jobsImported ?? 0} / AI 服务商 ${r.aiSuppliersImported ?? 0}`)
      await loadAll()
    }
    backupMode.value = null
  } catch (e) {
    const code = e.data?.code
    toast(code === 'WRONG_SECRET' ? '备份解密密码错误' : code === 'WRONG_PASSWORD' ? '管理员密码错误' : e.message, 'error')
  } finally { saving.value = false }
}
</script>
