---
id: I015
title: Stop hook judges by the session's own writes
status: done
started: 2026-12-26T14:41:01+01:00
finished: 2026-12-26T14:41:01+01:00
---
# I015 · Stop hook judges by the session's own writes

## Goal
A check for unrecorded work that other sessions, merges and worktrees cannot confuse.

## Steps
- 2026-12-26T14:41:01+01:00 · round 3 found eight bugs; the check rewritten around what the session wrote, tests rewritten and split to run side by side · all tests pass; affects how every vegvord folder is asked for its record

## Current state
Rewritten; a new series of at most three review rounds follows.

## Decisions
D008

## Risks
none: a missed or needless reminder, no data

## Challenges
Knowing which paths a shell command writes to; readers, tests, git and builds are left out by a list of writers.

## Bottlenecks
none: the suite went from 42 to about 18 seconds

## Proposals for improvement
none: nothing new

## Evidence
`node --test tests/*.test.mjs` → tests 55, pass 55, fail 0
