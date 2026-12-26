---
id: D005
title: Rename the skill to ddd without breaking existing records
status: superseded
proposed: 2026-12-26T13:58:24+01:00
decided: 2026-12-26T13:58:24+01:00
decided_by: Srdjan Kojic
recorded_after: true
superseded_by: D007
---
# D005 · Rename the skill to ddd without breaking existing records

## Question
How is the skill renamed to ddd while records and links made under the old name keep working?

## Option A
New name everywhere, both markers accepted, old folder path kept as a link.
- Why it would be better: no record has to be rewritten.
- What could go wrong: the old name lives on in history; ddd usually means domain-driven design.

## Option B
Rewrite the marker and name in every record.
- Why it would be better: one name.
- What could go wrong: rewrites history in five projects.

## Recommendation
Option A. The description says it is not domain-driven design. The GitHub repository keeps its name until the owner decides, because two public sites link to it.

## Human decision
> Lets' inspect noni-docuentation-tracking skill, to see what is good and what could be improved and let's rename it to "ddd" (short for document driven development)

— Srdjan Kojic, 2026-12-26T13:58:24+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- SKILL.md
- README.md
- scripts/tracking.mjs
- assets/templates/README.md

## Consequences
The words decide the rename; Option A is the agent's way of doing it. Open: the name of the GitHub repository.
