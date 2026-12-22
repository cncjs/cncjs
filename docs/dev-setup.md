# Developer setup

## Prerequisites

- Node.js (see `engines.node` in `package.json`) and Yarn 4 (`corepack enable`)
- `socat` (virtual serial port for the Grbl simulator): `brew install socat` or `apt-get install socat`
- `yarn install`
- For e2e tests: `npx playwright install chromium`

Checks before a merge: `yarn test` (Jest), `yarn typecheck`, `yarn eslint` (0 errors expected), `yarn build-prod`, `yarn e2e`.

## Repository layout

Yarn workspaces monorepo: `apps/{server,web,desktop}`, `packages/shared`, `tools/grbl-simulator`, `e2e` (see `AGENTS.md`).
`yarn install` at the root installs everything; workspace packages are linked into `node_modules/@cncjs-next/`.
`yarn workspaces list` shows them.

## Build

```
yarn build-prod      # writes dist/cncjs (takes a few minutes); build-dev writes output/cncjs, build-latest adds the commit id to the version
yarn smoke:dist      # clean-install check of dist/cncjs: npm install --omit=dev in a temp dir, start the server, expect HTTP 200 (needs network)
```

`dist/cncjs` is the packaged app (server, web bundle, electron entry, compiled `shared/`, generated `package.json`
whose dependencies are the union of `apps/server` and `apps/desktop` plus `"@cncjs-next/shared": "file:./shared"`).
`scripts/assemble-dist.js` creates that manifest. `packages/shared` is compiled to `packages/shared/dist` (CommonJS) for the
Node runtime; webpack, jest, tsc and ESLint use its TypeScript source through the `@cncjs-next/shared` aliases.

## Run manually against the Grbl simulator

```
scripts/e2e/start-stack.sh      # simulator + socat bridge + cncjs, foreground, Ctrl-C stops all
```

Then open http://127.0.0.1:8100/, choose `/tmp/ttyGRBL-e2e` (controller type Grbl) and click Open.
The stack uses a throwaway config in the OS temp dir (your `~/.cncrc` is untouched). Set `E2E_VERBOSE=1` to
see the output of all child processes. It requires `dist/` (see Build).

The older `tools/grbl-simulator/start-with-cncjs.sh` (serial path `/tmp/ttyGRBL`) still works for a manual setup.

## End-to-end tests

```
yarn e2e                         # assumes dist/ exists, fails with a clear message otherwise
yarn e2e:build                   # yarn build-prod, then yarn e2e
yarn e2e --project=desktop e2e/specs/motion.spec.js   # extra args go to `playwright test`
```

Playwright starts and stops the stack itself (`webServer` in `playwright.config.js`). Specs live in `e2e/specs`,
helpers in `e2e/support`, sample G-code in `e2e/fixtures`. Projects: `desktop` (1440x900, all specs),
`tablet-landscape` (1280x800), `tablet-portrait` (800x1280) (layout + tablet specs; Chromium with an Android tablet user agent, touch, 2x) and `tablet-small` (1024x600, layout + tablet-shell specs only). Specs run serially because the
simulator is a single shared machine; its machine position persists between specs, so specs only assert
work position or relative machine movement.

Failure traces and screenshots go to `e2e/artifacts/`, the HTML report to `e2e/report/` (both gitignored):
`npx playwright show-trace e2e/artifacts/<test>/trace.zip`.

## Configuration for local work

The server reads `~/.cncrc` (or `--config <file>`). Options that matter when developing the tablet UI or pendants:
`watchDirectory` (none by default; `CNCJS_FILES_DIR` names a folder that is created),
`allowedOrigins` (list of origins, e.g. `["http://localhost:3000"]`, for a pendant dev server on another origin; the effective list is
logged at start-up). The e2e stack uses a throwaway config and a temp files directory.

The tablet UI is at `/?ui=tablet`; to test on a real tablet over the LAN follow `docs/tablet-test-checklist.md` (HTTPS is needed for the PWA install).

## Ports and paths used

| What | Value |
|---|---|
| cncjs (e2e stack) | 127.0.0.1:8100 (`CNCJS_E2E_PORT`) |
| Grbl simulator TCP | random free port (internal) |
| Virtual serial port | `/tmp/ttyGRBL-e2e` (`CNCJS_E2E_SERIAL`) |
| Manual dev server (`yarn start-server-dev`) | 8000 (restart it after every build: an old server serving a new bundle breaks the socket) |

## Simulator limitations

- `G10 L20` (used by the "zero out work offsets" buttons) was added to the simulator for the e2e suite.
- Reset or Stop while moving raises `ALARM:3` (as real Grbl); specs unlock afterwards.
- Homing (`$H`) takes about 24 s of simulated travel, so it is not covered by the e2e suite.
