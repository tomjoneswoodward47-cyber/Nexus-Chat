import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default [
  // `welcome-hub` is an accidental nested copy of this repo (see .gitignore);
  // `.playwright-browsers` is a gitignored browser download; `backend/dist` is
  // the compiled output of the signalling server (also build output).
  { ignores: ['dist', 'backend/dist', 'android', 'ios', 'welcome-hub', '.playwright-browsers'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    settings: { react: { version: '18.3' } },
    plugins: {
      react,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      ...reactHooks.configs.recommended.rules,
      'react/jsx-no-target-blank': 'off',
      'react/prop-types': 'off',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: ['api/**/*.js', 'scripts/**/*.js', 'server/**/*.js', 'tests/**/*.mjs', '*.config.js', 'test-npm.mjs', 'middleware.js'],
    languageOptions: {
      globals: globals.node,
    },
  },
]
