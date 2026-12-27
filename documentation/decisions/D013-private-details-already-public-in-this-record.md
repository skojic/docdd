---
id: D013
title: Private details already public in this record
status: accepted
proposed: 2026-12-27T08:53:16+01:00
decided: 2026-12-27T08:53:16+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D013 · Private details already public in this record

## Question
This repository is public and older files of its record name other projects. Clean them up?

## Option A
Only prevent new ones: a rule, and a warning for new lines.
- Why it would be better: the record stays as written, and no history is rewritten.
- What could go wrong: the old lines stay public.

## Option B
Edit the old files, and rewrite the history of the repository.
- Why it would be better: the names are gone from this repository.
- What could go wrong: every copy and link breaks, and copies made meanwhile keep them.

## Recommendation
Option A: names of projects and ways of working, no passwords found in a quick search.

## Human decision
> yes, go with your recommendations on both

— Srdjan Kojic, 2026-12-27T08:53:16+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- scripts/tracking.mjs
- SKILL.md

## Consequences
`check` warns about lines not yet on the main branch of the remote. Revisit if something harmful is found in the old files.
