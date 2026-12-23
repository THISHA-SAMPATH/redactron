# Release checklist

For a maintainer preparing a release candidate. Every box needs a recorded result; a box that was not run stays unticked and is listed as such in the release notes. Commands are run from the repository root on the exact commit being released.

## 1. Clean state

- [ ] `git status` is clean and `git log -1` is the commit you mean to release (record the hash).
- [ ] `npm ci` (exact versions from `package-lock.json`).
- [ ] `npm audit`: record the result; any advisory is assessed in `docs/SUPPLY_CHAIN.md`.
- [ ] Vitest is still pinned at exactly 4.1.12 and `onnxruntime-web` at 1.31.1 (`package.json`).

## 2. Automated checks

| Command | Expected | Notes |
|---|---|---|
| `npm audit --audit-level=high` | 0 vulnerabilities | CI runs the same |
| `npm run lint` | no problems | ESLint 10 |
| `npm run typecheck` | no errors | core decision modules (`tsconfig.json`) |
| `npm run format:check` | all files formatted | `src/background.js`, `src/background/` |
| `npm test` | all pass | unit and integration, mocked chrome APIs |
| `npm run test:e2e` | all pass | Playwright Chromium: real extension, form-submission bypasses, secret fields, accessibility |
| `npm run test:mutation` | every mutation killed | security mutation suite |
| `npm run bench:lock` | "33 locked files unchanged" | historical benchmark record |
| `npm run test:native -- --browser=chrome` | all checks pass | headed; real toolbar popup and native side panel |
| `npm run test:lifecycle` | all checks pass | headed, about 4 minutes; real idle service-worker termination; check 12 fails if any offscreen document is created |
| `npm run package` (twice) | writes `dist/redactron-chrome-mv3.zip` and its SHA-256; both runs give the same SHA-256 | fails if any runtime or linked file, or a module the worker imports, is missing |
| `node benchmarks/js/phase17_rules.mjs` | report written | only if `src/redaction.js` changed: compare with `--before` and record the change |

## 3. Package audit

- [ ] Unzip `dist/redactron-chrome-mv3.zip` into an empty folder and list it. It contains `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.txt`, the manifest, icons, popup, side panel, `ui/tokens.css`, the font with its OFL licence, and `src/`. It contains **no** `dist/nerWorker.bundle.js`, ONNX Runtime WASM or `src/nerHost.*` in a rules-only build, no `.map` files, no tests, no benchmark data, no `node_modules`.
- [ ] `manifest.json` in the zip: name is "Redactron — Privacy-First Page Guide"; permissions are exactly `activeTab`, `scripting`, `sidePanel`, `storage` (no `offscreen`); no `host_permissions` or `optional_host_permissions`; CSP exactly `script-src 'self'; object-src 'self'; connect-src 'self';` (no `'wasm-unsafe-eval'`).
- [ ] `THIRD_PARTY_NOTICES.txt` lists exactly the bundled packages (react, react-dom, scheduler, lucide-react) and the font.
- [ ] Load the unzipped folder with **Load unpacked** in a fresh Chrome profile; the popup and side panel open without console errors.

## 4. Manual checks (need a person)

From `docs/compatibility/MANUAL_CHECKS.md`. Record date, Chrome version, result and notes in its table.

- [ ] M1 toolbar click and approval flow
- [ ] M2 `activeTab` after a same-site navigation
- [ ] M3 step to a different site
- [ ] M4 unsupported pages
- [ ] M6 no site access at install
- [ ] M7 approval expiry (or `node scripts/docs/capture-states.mjs --expiry`, which waits the real 10 minutes)
- [ ] M9 screen reader
- [ ] M11 form submission on a real installed extension
- [ ] M12 real browser zoom

As of 2026-12-23 **none of these has been run.** A release candidate built before they are run is a candidate, not a release.

## 5. Documentation

- [ ] `CHANGELOG.md` has an entry for this version with the test counts from section 2.
- [ ] Screenshots are current: `node scripts/docs/capture-screenshots.mjs` (README) and `node scripts/docs/capture-states.mjs` (every state), both after `npm run build`.
- [ ] `docs/KNOWN_LIMITATIONS.md` still matches the code.

## 6. Decisions only the owner can make

- [x] Product name decided (2026-12-23): "Redactron — Privacy-First Page Guide".
- [x] `offscreen` and `'wasm-unsafe-eval'` removed from the rules-only release (2026-12-23).
- [ ] Publishing: Chrome Web Store listing, privacy declarations and any tag or release are done by the owner. Nothing in this repository publishes.
