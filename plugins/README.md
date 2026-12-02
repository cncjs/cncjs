# CNCjs plugin marketplace

The `cncjs` marketplace offers independent plugins for applications that use
CNCjs v1. Install only the plugins you need; none installs another.

| Plugin | Use it for |
| --- | --- |
| [cncjs-custom-widget](cncjs-custom-widget/skills/cncjs-custom-widget/SKILL.md) | Develop, mount, and test an external iframe widget |
| [cncjs-pendant](cncjs-pendant/skills/cncjs-pendant/SKILL.md) | Develop a read-only pendant display or dashboard |

## Installation

Add the marketplace once, then install the plugins you need. These commands
change your client's marketplace and plugin registry.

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

Refresh the marketplace, then update each installed plugin you use. Replace
`<plugin-name>` with a plugin name from the table.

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
