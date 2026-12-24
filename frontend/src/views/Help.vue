<template>
  <div class="grid md:grid-cols-2 gap-4">
    <div class="card p-5">
      <h3 class="font-bold text-slate-900">自动化任务类型体系</h3>
      <ul class="mt-3 space-y-2 text-[13px] text-slate-600 leading-relaxed">
        <li>⚡ <b>TG 自动签到</b>：向机器人发送启动命令，自动点击签到按钮，支持 AI 视觉识别、随机按钮、图片验证码与 Cloudflare 验证。</li>
        <li>🎬 <b>Emby 观影保活</b>：多账号轮询播放指定时长，周期排程降低被清退风险。</li>
        <li>🛠️ <b>自定义动作流</b>：用 Actions JSON 编排命令、按钮、等待等步骤。</li>
        <li>🚀 <b>抢注与快速轮询</b>：监听群组注册码，自动填用户名并提交注册。</li>
      </ul>
    </div>
    <div class="card p-5">
      <h3 class="font-bold text-slate-900">按钮与启动命令占位符</h3>
      <ul class="mt-3 space-y-2 text-[13px] text-slate-600 leading-relaxed font-mono">
        <li>{aiBtn:提示词} — AI 智能识别并审核按钮</li>
        <li>{anyBtn} — 随机点击一个按钮</li>
        <li>{aiInput} / {aiInput:N} — AI 识别图片验证码</li>
        <li>{num:4} / {word:4} / {uuid} — 随机数字/单词/UUID</li>
        <li>{username} — 当前账号用户名</li>
      </ul>
    </div>
    <div class="card p-5">
      <h3 class="font-bold text-slate-900">Emby 防封与智能保活机制</h3>
      <p class="mt-3 text-[13px] text-slate-600 leading-relaxed">
        周期排程建议 7-15 天随机间隔，配合时间窗口随机触发；真实观看拉流模拟正常播放流量；
        可绑定出口代理固定 IP；上报前校验文件真实可播，避免异常记录。
      </p>
    </div>
    <div class="card p-5">
      <h3 class="font-bold text-slate-900">任务模板分发机制</h3>
      <p class="mt-3 text-[13px] text-slate-600 leading-relaxed">
        模板可批量派发到多个账号生成子任务；修改模板会自动同步到关联子任务（Emby 每任务凭据保留）；
        编辑任务时可「另存为模板」提取参数复用。删除模板只解绑关联任务，不删除任务本身。
      </p>
    </div>
  </div>
</template>
