---
id: D008
title: How the Stop hook knows that work was not recorded
status: accepted
proposed: 2026-12-26T14:41:01+01:00
decided: 2026-12-26T14:41:01+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D008 · How the Stop hook knows that work was not recorded

## Question
Three review rounds found 10, 11 and 8 real bugs in telling who changed what from file times, commits and branches. How should the Stop hook judge linked projects?

## Option A
By the session's own calls: it wrote in a project after it last wrote the record that owns it, so ask once.
- Why it would be better: nothing another session, a checkout or a merge does can change the answer.
- What could go wrong: it can ask when nothing was worth recording, and a script that names no files stays unseen.

## Option B
Keep comparing file times, commit dates and branches.
- Why it would be better: also sees changes a command did not name.
- What could go wrong: always one more edge case.

## Recommendation
Option A, for commits in the own project too. The older check, uncommitted files newer than the record, stays for the own project.

## Human decision
> yes

— Srdjan Kojic, 2026-12-26T14:41:01+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- adapters/claude-code/stop-hook.mjs
- adapters/claude-code/session.mjs

## Consequences
The yes answered: rewrite the check with the simpler rule, up to three new review rounds, then merge and publish the two links.
