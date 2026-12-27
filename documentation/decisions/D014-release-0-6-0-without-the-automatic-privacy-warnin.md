---
id: D014
title: Release 0.6.0 without the automatic privacy warning and without a fourth review
status: accepted
proposed: 2026-12-27T09:56:46+01:00
decided: 2026-12-27T09:56:46+01:00
decided_by: Srdjan Kojic
---
# D014 · Release 0.6.0 without the automatic privacy warning and without a fourth review

## Question
Three reviews each found new gaps, most of them in the automatic privacy warning. How does the release end?

## Option A
Take the warning out, fix the two other problems that block, test, and merge without another review.
- Why it would be better: the part without a natural end is gone, and the rest can be used.
- What could go wrong: a rare fault gets through; going back to 0.5.1 is possible.

## Option B
Fix all findings and review again.
- Why it would be better: the warning would be in the release.
- What could go wrong: the next review finds the next gap.

## Recommendation
Option A.

## Human decision
> yes, finish 0.6 this way and merge it

— Srdjan Kojic, 2026-12-27T09:56:46+01:00

## Affects
- scripts/tracking.mjs
- SKILL.md

## Consequences
The warning that D013 mentions is not in 0.6.0; its rule stays, and nothing checks it. The exception from the review is for this release only.
