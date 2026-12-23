# Contributing to Redactron

Thanks for helping. Redactron is a privacy and security tool, so a change is judged first on whether it keeps the
guarantees below, then on whether it is useful.

## Ground rules (not negotiable)

- **A web page must never be able to approve its own action.** Approval happens only in the side panel.
- **No new network access.** No host permissions, no remote code, no analytics. The CSP stays
  `script-src 'self'; object-src 'self'; connect-src 'self';`.
- **No new permissions** without an issue that explains why, discussed first. `activeTab`, `scripting`, `storage`,
  `sidePanel` is the full list today.
- **Original sensitive values never leave the device**, and never reach logs, receipts, diagnostics or the side panel.
- **Rules-only release.** Do not add a learned model to the shipped extension.
- **Synthetic data only.** No real personal data, credentials or captures of private pages in tests, issues, fixtures
  or screenshots.
- **Do not weaken a test or a security check to make a change pass.** If a test is wrong, explain why in the pull
  request and fix the test on its own.

## Set up

Node.js 20.19 or later (verified on 24, which CI uses) and npm. Python 3.11 only if you work on `benchmarks/` or `ai/`.

```powershell
npm ci
npm run build
```

Load the unpacked extension from the repository folder at `chrome://extensions` (Developer mode on). See
`docs/INSTALL.md` and `docs/DEVELOPMENT.md`.

## Before you open a pull request

Run what CI runs (`.github/workflows/ci.yml`):

```powershell
npm audit --audit-level=high
npm run lint
npm run typecheck
npm run format:check
npm test
npm run bench:lock        # the 33 locked benchmark files must be unchanged
npm run build
npm run test:e2e
```

If you touch a security path (the service worker, the brokers, the action policy, the side panel, the page scripts),
also run `npm run test:mutation` and add a mutation for the new check (`scripts/security/mutation-test.mjs`). Every
injected defect must be caught.

If you change detection (`src/redaction.js`), run `node benchmarks/js/phase17_rules.mjs` before and after
(`--before <old file>`), and put the change in precision and recall in the pull request. Tune on the `dev` split
only. The `test` split is held out.

## Style

- `src/background.js` and `src/background/` are formatted with Prettier 3.3.3 (`.prettierrc.json`); run
  `npx --yes prettier@3.3.3 --write src/background.js src/background`. Other files keep their existing layout. Do not
  reformat files you are not changing.
- Messages shown to users come from `src/userMessages.js` and say what happened and what to do next.
- Keep pull requests small and focused, with a plain description of what changed and how you tested it.

## Licence

By contributing you agree that your contribution is licensed under the Apache License 2.0 (`LICENSE`).

## Security issues

Do not open a public issue for a vulnerability. Follow `SECURITY.md`.
