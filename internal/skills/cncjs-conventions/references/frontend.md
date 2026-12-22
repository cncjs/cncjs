# Frontend patterns

All source paths below are relative to the repository root.

## Locate the change

| Path | Responsibility |
| --- | --- |
| `apps/web/src/index.jsx` | Mounting, i18next initialization, GridSystem and Router providers, controller connection |
| `apps/web/src/containers/` | App shell and routes (`App.jsx`), Header, Sidebar, Login, Settings, Workspace |
| `apps/web/src/components/` | Shared presentational components |
| `apps/web/src/widgets/` | Widget implementations and `WidgetConfig.js` |
| `apps/web/src/store/` | Application and session state backed by `apps/web/src/lib/immutable-store.js`, plus `defaultState.js` |
| `apps/web/src/api/index.js` | Superagent-based API client used by containers and widgets |
| `apps/web/src/lib/` | Client controller, config, i18n, units, logging, DOM and Three.js helpers |
| `apps/web/src/styles/`, `*.styl` | Global and component Stylus styles |

## Conventions

- This is React 18. Older widgets are classes (`Component` or `PureComponent`)
  with instance fields and lifecycle methods (`UNSAFE_` prefixed where still
  used). Preserve their behavior when changing them. New code is TypeScript
  with function components; read machine state with `useMachine` or
  `connectMachine`. Do not add `propTypes` or another component library.
- Use the existing shared components (`apps/web/src/components`, wrappers that
  replaced most `@trendmicro/react-*` packages). Style
  with Stylus: component `.styl` files are processed as CSS Modules and commonly
  imported as `styles`; `apps/web/src/styles` is processed globally. Do not add a
  separate `.module.css` or Sass convention.
- Import application modules with the `app/...` prefix, resolved from `src`.
  The webpack alias `@app` exists, but existing code uses `app/...`. Jest maps
  `app/...` to `apps/web/src/...`.
- Use `apps/web/src/api/index.js` for app API calls. Its Superagent requests add a
  bearer token from `store.get('session.token')` when one exists, and apply
  no-cache headers. G-code download instead submits a form with the token in a
  field; follow the existing transport for the endpoint.
- Keep application and session state in the existing store and controller event
  flow. Use component state only for local UI state.
- Widget layout, lifecycle, and persistence have a dedicated procedure; do not
  add another widget registry or persistence mechanism.
- User-visible strings require the localization workflow, not an unreviewed
  manual replacement of generated keys.

When changing a shared component, inspect its callers and nearby tests. A new
widget may also need workspace registry or layout changes; an existing widget
behavior change usually does not.
