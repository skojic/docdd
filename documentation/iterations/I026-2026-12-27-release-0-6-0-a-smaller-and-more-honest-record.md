---
id: I026
title: Release 0.6.0: a smaller and more honest record
status: done
started: 2026-12-27T08:50:54+01:00
finished: 2026-12-27T08:53:16+01:00
---
# I026 · Release 0.6.0: a smaller and more honest record

## Goal
A record that is short where it can be: reports with open and recent items only, one command for a small fix, small decisions by the agent, paths checked only where they still matter, private things named before they are published. Done when a report of the largest record is under 10 KB, a small fix is one command, and existing records still pass.

## Steps
- 2026-12-27T08:53:16+01:00 · Short reports and a fuller status; fix; decide --agent; paths checked in open work and current decisions; privacy rule and warnings · 148 tests pass

## Current state
All five parts work and SKILL.md describes them. Sessions start from `status`. Not merged: the owner is asked first.

## Decisions
D012, D013

## Risks
none: a short report may leave out something important; it says what it leaves out, and lists everything open

## Challenges
Finished iterations are no longer checked for missing paths, so `finish` looks at them once.

## Bottlenecks
none: nothing waited

## Proposals for improvement
P005 is partly met: small choices no longer need a quote. P004, P006, P008, P009 and P010 stay open.

## Evidence
`node --test tests/*.test.mjs`: pass 148, fail 0; 8 of them new, in `tests/smaller.test.mjs`. On a copy of the largest record the report went from 36 KB to 8.3 KB, with all open items. Three copied records pass the check. Not tested: whether agents follow the new rules (P008), and patterns of keys other than the listed ones.
