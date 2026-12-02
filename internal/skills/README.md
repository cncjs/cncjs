# CNCjs contributor skills

These skills support work on CNCjs core.

| Skill | Use it for |
| --- | --- |
| [cncjs-controller](cncjs-controller/SKILL.md) | Controller protocols, integration, simulator and safety verification |
| [cncjs-conventions](cncjs-conventions/SKILL.md) | Repository architecture and development patterns |
| [cncjs-i18n](cncjs-i18n/SKILL.md) | Extracting changed source strings, updating translations, or auditing completeness without extraction |
| [cncjs-pr](cncjs-pr/SKILL.md) | Drafting PR and commit text, deciding whether a changeset is needed, and drafting its content |
| [cncjs-technical-writing](cncjs-technical-writing/SKILL.md) | English documentation, translation, and review |
| [cncjs-version](cncjs-version/SKILL.md) | Maintaining dependencies, runtime support, and packaging; inspecting or carrying out authorized release work |
| [cncjs-workspace](cncjs-workspace/SKILL.md) | Workspace widgets, layout, state and browser behavior |

## Use in a checkout

Start the client from the CNCjs checkout or a subdirectory. The
`.claude/skills/` and `.agents/skills/` directories link to these contributor skills:

- **Claude Code:** `.claude/skills/<name>`; for example, `/cncjs-conventions`.
- **Codex:** `.agents/skills/<name>`; for example, `$cncjs-conventions`.
- **omp:** for example, `skill://cncjs-conventions`.

Use a checkout that preserves symbolic links. Edit skills in
`internal/skills/`, not through the links.

For external widgets and read-only pendants, see the [CNCjs plugin marketplace](../../plugins/README.md).
