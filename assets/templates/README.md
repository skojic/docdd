{{marker}}
# Documentation

The build record of this project, kept with the docdd skill since {{created}}.

- `state-report-<date>-<hhmm>.md`: dated snapshots. For the state right now, run `tracking.mjs status`.
- `iterations/`: one file per iteration: goal, steps, state, decisions, risks, challenges, bottlenecks, proposals, evidence.
- `fixes/`: small fixes, one line and one file each.
- `decisions/`: one file per decision, with the options, the recommendation and the human's own words, or the agent's reason for a small one.
- `challenges/`: the end-of-build challenge: claims, reasoning, evidence, questions and answers.
- `risks.md`: the risk register.
- `proposals.md`: proposals for improvement with ids (P00N) and a status, so none drops out of view.
- `code-map.md` (optional): one row per module: path, purpose, the decisions that shaped it, its tests, the last iteration that touched it.
- `check-log.jsonl`: every run of the check, pass or fail, for measuring the record. Local only (in `.gitignore`), because every check run changes it.

Check the record: `node <skill>/scripts/tracking.mjs check`.
