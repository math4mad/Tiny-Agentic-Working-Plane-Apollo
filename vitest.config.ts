import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // 测试运行在 Node 环境：统一使用 node 导出条件，避免 graphql 的 CJS/ESM 双实例。
    conditions: ['node'],
  },
  test: {
    environment: 'node',
    server: {
      deps: {
        inline: [/@graphql-tools\//, /^graphql$/],
      },
    },
    include: ['tests/**/*.test.ts'],
  },
})
