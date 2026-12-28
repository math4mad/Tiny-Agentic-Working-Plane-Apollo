import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

/** Vite 配置：React 插件、Tailwind v4 插件，以及 `@/*` 路径别名。 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // 运行数据 / 构建产物变化不应触发 dev server 全页刷新（其他客户端写入任务时保持当前页面状态）。
    watch: {
      ignored: [
        '**/.agentworkingplane/**',
        '**/workspaces/**',
        '**/dist/**',
        '**/dist-server/**',
        '**/coverage/**',
      ],
    },
    // 允许经 Tailscale Serve / MagicDNS（*.ts.net）反代访问开发服务器（默认只允许 localhost）。
    allowedHosts: ['.ts.net'],
    // 浏览器经 Vite 开发服务器同源访问 Node Apollo Server。
    proxy: {
      '/graphql': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        ws: true,
      },
      // 站内固定内容（/content）与附件浏览 / 下载由 Node 服务提供，开发模式同源代理。
      '/content': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/attachments': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '^/projects/[^/]+/attachments/export': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
})
