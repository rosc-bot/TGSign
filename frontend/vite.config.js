import { defineConfig } from "vite"
import vue from "@vitejs/plugin-vue"
export default defineConfig({
  plugins: [vue()],
  // 资产文件名带 v10 后缀：绕开此前被 CF 缓存的 500 响应 URL（错误响应已禁缓存，防复发）
  build: {
    outDir: "../public", emptyOutDir: false, assetsDir: "assets",
    rollupOptions: { output: {
      entryFileNames: "assets/[name]-[hash]v10.js",
      chunkFileNames: "assets/[name]-[hash]v10.js",
      assetFileNames: "assets/[name]-[hash]v10[extname]",
    } },
  },
  server: { proxy: { "/api": "http://127.0.0.1:3100" } }
})
