# docdd

Documentation-driven development. Formerly `noni-documentation-tracking`; records made under that name keep working.

An agent skill (Agent Skills format, `SKILL.md`) that keeps a project's build record in `documentation/` while it is built: iterations, steps, small fixes, decisions with the human's own words (small ones by the agent, with a reason), risks, challenges, bottlenecks, proposals, and dated state reports. `scripts/tracking.mjs` writes ids, timestamps and decisions and checks the record pass/fail, including that the paths and `decision: D00N` code markers it cites exist; the agent writes the prose.

## Install
- **Claude Code:** link or copy this folder to `~/.claude/skills/docdd` (all projects) or `<project>/.claude/skills/`.
- **Other agents that read Agent Skills:** copy the folder into that tool's skills directory. The folder name must be `docdd`.
- **Agents without skill support:** add to the project's `AGENTS.md`: "Keep the build record with `<path>/docdd/SKILL.md`; read it at the start of every session."
- **Optional, Claude Code:** `adapters/claude-code/stop-hook.mjs` keeps a session from ending while the record fails its check or lags behind changed files; when files changed and no iteration is in progress, it asks for one to be opened first. It acts only where `documentation/README.md` carries the skill's marker; other `documentation/` folders are left alone. Without git it compares file times. Register it as a `Stop` hook:
  `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node /absolute/path/to/docdd/adapters/claude-code/stop-hook.mjs"}]}]}}`
- **Optional, linked projects:** list projects that affect each other in `~/.claude/linked-projects.json` (format in `scripts/links.mjs`). They share one record, and `adapters/claude-code/linked-projects-hook.mjs`, registered for `SessionStart` and `UserPromptSubmit`, tells each session what changed in the others.

## Upgrading a v0.1 record
Run `node <skill>/scripts/tracking.mjs upgrade` in the project, then `check`. Items created before the upgrade keep the rules they were written under; nothing is rewritten or back-filled.

## Test
`node --test tests/*.test.mjs` (Node 18+, no dependencies).

## Made by
Made with love by Srdjan Kojic via [nonisoft](https://noni-soft.com), free for everybody to use.

## Licence
MIT, see `LICENSE`.
