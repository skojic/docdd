---
id: I029
title: Release 0.6.0: no automatic privacy warning, and the end of the reviews
status: done
started: 2026-12-27T09:56:46+01:00
finished: 2026-12-27T09:56:46+01:00
---
# I029 · Release 0.6.0: no automatic privacy warning, and the end of the reviews

## Goal
Release 0.6.0 ends: the privacy warning is out, the two remaining problems that block are fixed, everything is tested, and it is merged.

## Steps
- 2026-12-27T09:56:46+01:00 · Privacy warning removed, the written rule stays; the agent cannot replace a human's decision through another one; a comment block between steps is no step · 157 tests pass

## Current state
Short reports, small fixes, small decisions by the agent and path checks are in the release. The privacy rule is written only.

## Decisions
D014

## Risks
none: a rare fault may remain, accepted in D014

## Challenges
The bar "any gap in the warning blocks" had no end, and every round of fixes gave the next review new code.

## Bottlenecks
Three rounds of review, most of them on one part that was not needed for the goal.

## Proposals for improvement
P011: the warning, at the moment of the push.

## Evidence
`node --test tests/*.test.mjs`: pass 157, fail 0, with a new test for each of the two problems. 1,790 random changes left no damaged record. On copies of three real records check passes and no earlier metric changed. The last changes had no review.
