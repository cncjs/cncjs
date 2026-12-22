# CNCjs agent instructions

## Project: cncjs

CNC machine controller — Node.js/Express backend + React frontend communicating over Socket.IO.

**Stack:**
- Frontend: React 18 (legacy class components + hooks, `useMachine`), React Router 6, TypeScript for new code, Stylus, Three.js (visualizer), local component library (`apps/web/src/components`)
- Backend: Node.js (see `package.json` `engines.node`, Node 24 only), Express 5, Socket.IO 4 (own JWT handshake middleware), serialport 13
- Build: Webpack 5, Babel 7, Yarn 4, Jest 30, ESLint 9 (flat config), Playwright e2e (`yarn e2e`) against the Grbl simulator

**Key commands:**
```
yarn dev          # dev server (Webpack + Express, concurrent)
yarn build        # production build
yarn lint         # ESLint + Stylint + i18n validation
yarn eslint       # ESLint only (apps/*/src, packages/*/src, scripts)
yarn test         # Jest (Node env, 10s timeout)
yarn typecheck    # tsc --noEmit
yarn e2e          # Playwright against the simulator (needs dist/, see docs/dev-setup.md)
```

**Structure:** Yarn workspaces monorepo (`apps/*`, `packages/*`, `tools/*`, `e2e`). Each workspace has its own `package.json` with only its own runtime dependencies; the root keeps tooling (eslint, jest, typescript, playwright, babel, webpack loaders, changesets) and the top-level scripts.
- `apps/web/` (`@cncjs-next/web`) — React frontend: `src/` (widgets, containers, styles, i18n), `index.hbs`, webpack configs
- `apps/server/` (`@cncjs-next/server`) — Express backend, machine controllers (Grbl/Marlin/Smoothie/TinyG): `src/` (+ `src/server-cli.js`), `static/`; the opt-in config key `allowedOrigins` (CORS) is read from `.cncrc`
- `apps/desktop/` (`@cncjs-next/desktop`) — Electron shell: `src/main.js`, `src/electron-app/`, `build/` (installer resources)
- `packages/shared/` (`@cncjs-next/shared`) — framework-independent code used by server and web (machine-state model, normalizers); import it as `@cncjs-next/shared/machine`
- `tools/grbl-simulator/` — Grbl simulator used in tests and by the e2e stack
- `e2e/` — Playwright specs (run against the simulator)
- `dist/cncjs/` — packaged app produced by `yarn build-prod` (stable layout: `server-cli.js`, `main.js`, `server/`, `app/`, `electron-app/`, `shared/`, generated `package.json`); `bin/cncjs`, the Dockerfile, electron-builder and CI use it. Never edit it.

**Conventions:**
- cncjs-next: new code in TypeScript (`.ts`/`.tsx`); existing `.js`/`.jsx` stay JS (`allowJs`) and are converted when touched. `yarn typecheck` must pass
- Machine state: read it from the shared store (`app/lib/machine`, `connectMachine`), never subscribe to `controller:state`/`workflow:state`/`controller:settings`/`sender:status` in widgets — see `docs/machine-state.md`
- Import aliases: `app/...` and `@app/...` → `apps/web/src`, `@cncjs-next/shared/...` → `packages/shared/src` (webpack, jest, tsconfig and the ESLint resolver all map them; keep them in sync). Server and shared code is imported by package name, not by relative paths across workspaces
- Dependencies belong to the workspace that imports them (`apps/web`, `apps/server`, ...), not to the root. Check with `yarn workspaces list` / the workspace `package.json`
- Stylus for styles; component styles use CSS Modules, not Sass
- i18next for all user-facing strings (frontend and server)
- ESLint extends `trendmicro` config

Task-specific contributor skills are listed in [internal/skills/README.md](internal/skills/README.md).

---

## Guidelines

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.
