import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['.wxt/**', '.output/**', 'dist/**', 'node_modules/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.es2022,
        chrome: 'readonly',
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  // Enforce AGENTS.md §2: src/domain/ must remain pure TypeScript with zero browser/UI/IO deps.
  {
    files: ['src/domain/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'chrome', message: 'src/domain/ must not access Chrome extension globals.' },
        { name: 'window', message: 'src/domain/ must not access browser DOM globals.' },
        { name: 'document', message: 'src/domain/ must not access browser DOM globals.' },
        { name: 'localStorage', message: 'src/domain/ must not access browser storage globals.' },
        { name: 'indexedDB', message: 'src/domain/ must not access IndexedDB globals.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react-*',
                'wxt',
                'wxt/*',
                '**/browser/*',
                '**/storage/*',
                '**/ai/*',
                '**/parsers/*',
                '**/components/*',
                '**/features/*',
                '**/hooks/*',
              ],
              message:
                'src/domain/ must remain pure TypeScript with zero Chrome, WXT, React, storage, parser, or AI dependencies.',
            },
          ],
        },
      ],
    },
  },
  // Enforce AGENTS.md §2: Presentation layer must not touch IndexedDB or raw storage internals directly.
  {
    files: [
      'src/components/**/*.{ts,tsx}',
      'src/features/**/*.{ts,tsx}',
      'src/hooks/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/storage/repositories/*', '**/storage/encryption/*'],
              message:
                'Presentation components must go through application services or hooks, not raw storage repositories or vault internals.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['companion/**/*.mjs', 'scripts/**/*.mjs', 'tests/e2e/**/*.ts', 'playwright.config.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.es2022,
      },
    },
  },
  eslintConfigPrettier,
);
