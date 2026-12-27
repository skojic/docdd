---
id: D010
title: Which review findings keep release 0.5.1 from being merged
status: accepted
proposed: 2026-12-27T08:33:25+01:00
decided: 2026-12-27T08:33:25+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D010 · Which review findings keep release 0.5.1 from being merged

## Question
Five reviews each found real bugs, the later ones rarer. When is 0.5.1 good enough to merge?

## Option A
Only what loses or garbles the record, or works worse than 0.5.0, blocks. Rare cases no worse than today become proposals.
- Why it would be better: the live 0.5.0 has the faults this release removes, and a review of such a tool will probably always find something.
- What could go wrong: a rare fault stays in for a while; it is written down as a proposal.

## Option B
Review until no real bug is found at all.
- Why it would be better: the usual rule, without an exception.
- What could go wrong: it may never end, while the worse version is in use.

## Recommendation
Option A, after fixing the five findings of review 5 and one more review.

## Human decision
> yes, fix all five, review again and merge if nothing blocks

— Srdjan Kojic, 2026-12-27T08:33:25+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- scripts/tracking.mjs

## Consequences
For this release only, as D009 was for the one before.
