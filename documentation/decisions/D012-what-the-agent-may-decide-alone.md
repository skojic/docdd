---
id: D012
title: What the agent may decide alone
status: accepted
proposed: 2026-12-27T08:53:16+01:00
decided: 2026-12-27T08:53:16+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D012 · What the agent may decide alone

## Question
The human wants small things decided without asking, and the skill gives every decision to the human. Which may the agent take?

## Option A
What is easy to undo and stays inside one project. Going live, money, deleting data, privacy, what users see and what another project relies on stay with the human.
- Why it would be better: fewer questions, and the record says honestly who decided.
- What could go wrong: the agent takes something for small that is not; the report lists it and the human can overrule it.

## Option B
Nothing: every decision needs the human's words.
- Why it would be better: no doubt about who decided.
- What could go wrong: small choices stay unrecorded, or get a quote that decided nothing.

## Recommendation
Option A.

## Human decision
> yes, go with your recommendations on both

— Srdjan Kojic, 2026-12-27T08:53:16+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- scripts/tracking.mjs
- SKILL.md

## Consequences
`decide --agent --reason`; an agent's decision cannot replace one of the human.
