// ESLint (flat config) — rules for real bugs only: names that don't exist or aren't used, unreachable code, duplicate keys,
// assignments to constants and imports, comparisons that are always true or false. No style rules: formatting stays as it is.
// Run by .github/workflows/tests.yml (job «lint»):  npx eslint .
// The Edge Functions' TypeScript is checked by `deno check` (scripts/check-types.sh), not here.
import js from '@eslint/js';
import globals from 'globals';

const bugs = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
  // not bugs: empty catch / blocks on purpose, escapes that change nothing, regexes over control characters
  'no-empty': 'off', 'no-useless-escape': 'off', 'no-control-regex': 'off', 'no-prototype-builtins': 'off',
  'no-misleading-character-class': 'off', 'no-async-promise-executor': 'off',
  'no-self-compare': 'error', 'no-unmodified-loop-condition': 'error', 'no-unreachable-loop': 'error', 'no-template-curly-in-string': 'error',
  'no-constructor-return': 'error', 'no-promise-executor-return': 'off', 'array-callback-return': ['error', { checkForEach: false }],
};

export default [
  { ignores: ['research/**', 'theory/**', 'tests/_ref/**', 'tests/fixtures/**', 'docs/**', 'coins/**', 'node_modules/**', '.claude/**', '**/*.min.js'] },
  // the site: ES modules in the browser (math.js and alerts.js also run in Deno, with nothing Deno-specific in them)
  { files: ['app/**/*.js', '*.js', 'supabase/functions/_shared/*.js', 'tests/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } }, rules: bugs },
  // app/errlog.js is a classic script (it must run before the modules)
  { files: ['app/errlog.js'], languageOptions: { sourceType: 'script' } },
  // Node: CI drivers, scripts, the collector. The CI drivers also hold page.evaluate / addInitScript callbacks, which run in the page
  { files: ['scripts/*.js', 'scripts/*.mjs', 'eslint.config.mjs'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } }, rules: bugs },
  { files: ['tests/*.mjs'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node, ...globals.browser } }, rules: bugs },
  { files: ['server/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } }, rules: bugs },
  // scripts/history-job.js has no Node APIs: it also runs in the preview
  { files: ['scripts/history-job.js'], languageOptions: { globals: { ...globals.browser, ...globals.node } } },
];
