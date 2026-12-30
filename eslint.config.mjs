import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'dist-server/**',
      'dist-daemon/**',
      'site/dist/**',
      'app/.build/**',
      'app/dist/**',
      'app/.tmp/**',
      // Wails v3（Go）桌面 App spike：独立 Go 模块 + Vite 静态前端（含生成绑定），由 app-wails 自身工具链检查。
      'app-wails/**',
      '.agentworkingplane/**',
      'docs/**',
      'workspaces/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'site/src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      // 现有数据加载 / 订阅模式大量在 effect 中初始化状态；保留为告警不影响基线门禁。
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/purity': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    // TinyJS 桌面壳：前端启动页 / 兜底注入脚本是浏览器环境，backend 是 txiki.js 运行时。
    files: ['app/src/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        tiny: 'readonly',
        tjs: 'readonly',
      },
    },
  },
  {
    files: ['server/**/*.ts', 'daemon/**/*.ts', 'tests/**/*.ts', 'scripts/**/*.mjs', 'app/scripts/**/*.mjs', '*.config.ts', 'site/vite.config.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-useless-assignment': 'off',
      'preserve-caught-error': 'off',
      'no-control-regex': 'off',
    },
  },
  prettier,
)
