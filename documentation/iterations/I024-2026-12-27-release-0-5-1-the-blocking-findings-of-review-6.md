---
id: I024
title: Release 0.5.1: the blocking findings of review 6
status: done
started: 2026-12-27T08:41:51+01:00
finished: 2026-12-27T08:41:51+01:00
---
# I024 · Release 0.5.1: the blocking findings of review 6

## Goal
What blocks release 0.5.1 under D010 is fixed: ordinary words taken for ids, and a lock that could refuse a command. The two decision faults of review 6 too.

## Steps
- 2026-12-27T08:41:51+01:00 · Long ids count only once the register has reached 999; the lock warns and goes on when it cannot be had; completing a decision keeps its result and person; no circle of superseded decisions · 137 tests pass

## Current state
Fixed, each with a test. The lock has no process numbers any more: one older than 30 seconds is removed, and after 5 seconds of waiting a command warns and goes on. Left open: P009, P010. The owner approved this scope and a last review of these changes only.

## Decisions
D010

## Risks
none: without the lock two commands at once may lose a change, as in every version before

## Challenges
The lock was meant to protect the record and became a way to stop the work. A help must not be able to refuse.

## Bottlenecks
none: nothing waited

## Proposals for improvement
P009, P010

## Evidence
`node --test tests/*.test.mjs`: pass 137, fail 0. 16 processes at 165 abandoned locks: never two together, no warning. 2,185 random changes to risk files: no damage. Check, status and metrics are the same as 0.5.0 on six real records. Not tried: containers, Windows, network disks.
