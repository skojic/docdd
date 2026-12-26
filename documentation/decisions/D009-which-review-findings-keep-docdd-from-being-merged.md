---
id: D009
title: Which review findings keep docdd from being merged
status: accepted
proposed: 2026-12-26T15:06:21+01:00
decided: 2026-12-26T15:06:21+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D009 · Which review findings keep docdd from being merged

## Question
Three more review rounds found 17, 17 and 14 real bugs, most in unusual shell commands. When is the check good enough to merge?

## Option A
A crash, a hang, lost news or a wrong record check keeps it from being merged. A missed or needless reminder after an unusual command is a known limit.
- Why it would be better: shell text has endless forms, and such a reminder costs one step.
- What could go wrong: some work in a linked project goes unrecorded without a request.

## Option B
Review until no real bug is found at all.
- Why it would be better: the usual rule, without an exception.
- What could go wrong: it may never end, while the unmerged version is already in use.

## Recommendation
Option A, after fixing all findings known so far and one last review.

## Human decision
> yes

— Srdjan Kojic, 2026-12-26T15:06:21+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- adapters/claude-code/stop-hook.mjs
- adapters/claude-code/session.mjs
- adapters/claude-code/linked-projects-hook.mjs

## Consequences
The yes answered: fix the 14 findings, one last review with this bar and, if nothing blocking is left, merge and publish the two links. An exception for this pull request only.
