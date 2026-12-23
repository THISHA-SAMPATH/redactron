// Phase 17: lint for the shipped code and the build/test scripts. Rules: ESLint's recommended set, plus a few that
// matter for a security extension (no eval-like constructs). Formatting is Prettier's job, not ESLint's.
import js from "@eslint/js";
import globals from "globals";

const security = {
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-new-func": "error",
  "no-script-url": "error",
  // Empty catch blocks are deliberate here: a failed best-effort clean-up must not turn into a failure.
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }]
};
// Page scripts are injected with chrome.scripting.executeScript({files}) as classic scripts, not modules.
const PAGE_SCRIPTS = ["src/redaction.js", "src/tokenVault.js", "src/exposureScanner.js", "src/pageStateExtractor.js", "src/actionGrounder.js", "src/content.js", "sidepanel/sidepanel.js", "src/nerHost.js"];

export default [
  { ignores: [".venv*/**", "node_modules/**", "dist/**", "popup/popup.bundle.js", "test-results/**", "ai/**", "datasets/**", "models/**", "benchmarks/**", "src/workers/**", "docs/**"] },
  js.configs.recommended,
  {
    files: ["src/**/*.js"],
    ignores: PAGE_SCRIPTS,
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: { ...globals.serviceworker, ...globals.browser, chrome: "readonly" } },
    rules: security
  },
  {
    files: PAGE_SCRIPTS,
    languageOptions: { ecmaVersion: 2023, sourceType: "script", globals: { ...globals.browser, chrome: "readonly", module: "readonly" } },
    rules: security
  },
  {
    files: ["popup-src/**/*.{js,jsx}"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.browser, chrome: "readonly" } },
    rules: { ...security, "no-unused-vars": ["error", { varsIgnorePattern: "^React$" }] }
  },
  // The detection patterns are kept byte-for-byte as benchmarked; "\/" inside a character class is only stylistic.
  { files: ["src/redaction.js"], rules: { "no-useless-escape": "off" } },
  {
    files: ["scripts/**/*.{js,mjs}", "tests/**/*.{js,mjs}", "eslint.config.mjs", "*.config.{js,mjs}"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node, ...globals.browser, chrome: "readonly" } },
    rules: { "no-empty": ["error", { allowEmptyCatch: true }], "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }] }
  }
];
