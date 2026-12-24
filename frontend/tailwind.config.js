export default {
  content: ['./index.html', './src/**/*.{vue,js}'],
  theme: { extend: {
    fontFamily: {
      sans: ['-apple-system','BlinkMacSystemFont','"PingFang SC"','"Microsoft YaHei"','"Noto Sans SC"','system-ui','sans-serif'],
      mono: ['ui-monospace','SFMono-Regular','Menlo','Consolas','monospace']
    },
    colors: { sidebar: '#0a101f' }
  }},
  plugins: []
}
