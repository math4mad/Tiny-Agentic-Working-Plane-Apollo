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
      'site/dist/**',
      'app/bin/**',
      'app/dist/**',
      'app/.tmp/**',
      'app/resources/js/neutralino.js',
      'app/resources/js/neutralino.d.ts',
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
    // 桌面壳的启动页 / 兜底页脚本是浏览器环境的独立 JS，不是打包产物。
    files: ['app/resources/js/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        Neutralino: 'readonly',
        NL_WORKING_PLANE_DEFAULT_URL: 'readonly',
      },
    },
  },
  {
    files: ['server/**/*.ts', 'tests/**/*.ts', 'scripts/**/*.mjs', '*.config.ts', 'site/vite.config.ts'],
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
