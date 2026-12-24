# tg-media-checkin 前端源码

Vue 3 + Vite + Tailwind CSS 单页应用，构建产物输出到仓库根目录 `public/`。

## 开发
```bash
cd frontend
npm install
npm run dev    # 开发服务器，/api 代理到 127.0.0.1:3100
npm run build  # 构建到 ../public（不清空 public，保留 favicon/logo）
```

## 结构
- `src/App.vue` 登录页 + 侧边栏/移动端底部导航外壳 + 状态轮询
- `src/store.js` 全局状态、Toast、确认弹窗、数据加载
- `src/api.js` API 客户端（Bearer token、401 回登录）
- `src/views/` 8 个页面：Dashboard 大屏 / Jobs 任务 / Templates 模板 / Messenger TG会话 / Accounts 账号 / Logs 日志 / Settings 设置 / Help 帮助
- `src/components/` Modal / Toggle / Toasts / JobForm（任务与模板共用表单）

2026-12-19 重建：原前端只有构建产物无源码，本工程按现有界面与后端 API 等价重写，
并加入移动端底部导航、大屏状态总览卡、执行中状态与轮询、系统字体与 PWA manifest。
