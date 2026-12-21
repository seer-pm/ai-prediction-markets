import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { globalIgnores } from 'eslint/config'

export default tseslint.config([
  globalIgnores(['dist', 'src/infofi/vendor', 'skills/*/scripts']), // vendor: the winner's scripts, ported verbatim; skills: built from agent/
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // Whatever a person's wallet is asked to send or sign goes through @/utils/onOptimism. Not seen
    // here: a dynamic import(), or a call to the wallet's own `request`.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/utils/onOptimism.ts',
      'src/lib/on-chain/sessionWallet.ts', // session keys sign by themselves, always on Optimism
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['wagmi', 'wagmi/**', '@wagmi/core', '@wagmi/core/**', 'viem', 'viem/**'],
              importNamePattern:
                '^(use)?([wW]rite|[sS]end|[sS]ign|[dD]eploy)([A-Z]|$)|([wW]allet|[cC]onnector)Client$|^walletActions$',
              message: "Send and sign through @/utils/onOptimism: it checks the wallet's network and account first.",
            },
          ],
        },
      ],
    },
  },
  {
    // Ported verbatim from Seer's web/netlify/functions/utils so the P/L numbers stay
    // identical (see netlify/functions/utils/pnl/README.md). Kept close to upstream on
    // purpose — reformatting it would make the next re-sync a manual merge.
    files: ['netlify/functions/utils/pnl/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // Upstream discards fields by destructuring them into `_name`.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
])
