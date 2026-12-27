---
id: D011
title: Merge release 0.5.1 after review 7 without an eighth review
status: accepted
proposed: 2026-12-27T08:47:53+01:00
decided: 2026-12-27T08:47:53+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D011 · Merge release 0.5.1 after review 7 without an eighth review

## Question
Review 7 found four more faults, one of them blocking under D010. Is another review needed after they are fixed?

## Option A
Fix all four with tests and merge when every test passes.
- Why it would be better: each fix is a line or two, and 0.5.0, with worse faults, stays in use until the merge.
- What could go wrong: a mistake in a fix that no test catches; the merge can then be undone.

## Option B
One more review first.
- Why it would be better: the usual rule.
- What could go wrong: each round so far found something rarer, and the release waits.

## Recommendation
Option A.

## Human decision
> yes, fix all four, merge without another review, then start 0.6

— Srdjan Kojic, 2026-12-27T08:47:53+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- scripts/tracking.mjs

## Consequences
An exception for this release only.
