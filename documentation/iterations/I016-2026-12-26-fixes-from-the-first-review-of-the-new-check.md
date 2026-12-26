---
id: I016
title: Fixes from the first review of the new check
status: done
started: 2026-12-26T14:47:28+01:00
finished: 2026-12-26T14:47:28+01:00
---
# I016 · Fixes from the first review of the new check

## Goal
The new check reads shell commands exactly and handles overlapping groups.

## Steps
- 2026-12-26T14:47:28+01:00 · review found 17 real bugs, most in reading shell commands and in unusual groups; all fixed, each with a test · 80 tests pass; affects every vegvord folder and kvit, whose sessions run this hook

## Current state
All 17 findings fixed; second review of at most three follows.

## Decisions
D008

## Risks
none: a missed or needless reminder, no data

## Challenges
Shell text: redirects, comments, variables, sed scripts. Tests now compare the whole list of paths, so extra ones show. The trial on a real session found four more false alarms the tests had missed (chmod modes, names quoted in scripts, unknown variables, a wrapped tracking command).

## Bottlenecks
none: about 18 seconds for all tests

## Proposals for improvement
none: nothing new

## Evidence
`node --test tests/*.test.mjs` → tests 83, pass 83, fail 0. Tried on a real session of about 500 commands: five projects, a request only for the one with unrecorded changes
