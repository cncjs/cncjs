# CNCjs plugin marketplace

| Plugin | Audience | Use it for |
| --- | --- | --- |
| [cncjs-custom-widget](cncjs-custom-widget/skills/cncjs-custom-widget/SKILL.md) | External widget authors | Develop, mount, and test an iframe widget. |
| [cncjs-pendant](cncjs-pendant/skills/cncjs-pendant/SKILL.md) | External pendant and dashboard authors | Develop a read-only status display. |

## Installation

Add the marketplace for your client. Install only the plugins you need.

```sh
# Claude Code
claude plugin marketplace add https://github.com/cncjs/cncjs.git
claude plugin install cncjs-custom-widget@cncjs
claude plugin install cncjs-pendant@cncjs
```

```sh
# Codex
codex plugin marketplace add https://github.com/cncjs/cncjs.git
codex plugin add cncjs-custom-widget@cncjs
codex plugin add cncjs-pendant@cncjs
```

```sh
# OMP
omp plugin marketplace add https://github.com/cncjs/cncjs.git
omp plugin install cncjs-custom-widget@cncjs
omp plugin install cncjs-pendant@cncjs
```

## Upgrade

Replace `<plugin-name>` with `cncjs-custom-widget` or `cncjs-pendant`.

```sh
# Claude Code
claude plugin marketplace update cncjs
claude plugin update '<plugin-name>@cncjs'
```

```sh
# Codex
codex plugin marketplace upgrade cncjs
codex plugin list --marketplace cncjs --json
```

If Codex still reports stale installed content after the marketplace upgrade,
reinstall only the affected plugin:

```sh
# Codex: stale cache only
codex plugin remove '<plugin-name>@cncjs'
codex plugin add '<plugin-name>@cncjs'
```

```sh
# OMP
omp plugin marketplace update cncjs
omp plugin upgrade '<plugin-name>@cncjs'
```
