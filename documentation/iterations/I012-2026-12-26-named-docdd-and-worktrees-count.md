---
id: I012
title: Named docdd, and worktrees count
status: done
started: 2026-12-26T14:12:36+01:00
finished: 2026-12-26T14:12:37+01:00
---
# I012 · Named docdd, and worktrees count

## Goal
The final name everywhere, and records that keep working when each task has its own worktree.

## Steps
- 2026-12-26T14:12:37+01:00 · renamed to docdd, GitHub repository too · 48 tests pass, five real records pass check
- 2026-12-26T14:12:37+01:00 · stop hook and groups understand git worktrees, which the new branch-and-review order uses · test 'worktrees count for the project they were made from' passes

## Current state
Both work. The state is ready for review on branch docdd.

## Decisions
D007 (replaces D005)

## Risks
none: no new risk

## Challenges
The record itself may be updated in a worktree, so the freshest copy the session worked in counts.

## Bottlenecks
none: nothing waited

## Proposals for improvement
none: P004 to P008 stand

## Evidence
`node --test tests/*.test.mjs` → tests 48, pass 48, fail 0
