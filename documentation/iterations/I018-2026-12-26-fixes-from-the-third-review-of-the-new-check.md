---
id: I018
title: Fixes from the third review of the new check
status: done
started: 2026-12-26T15:06:21+01:00
finished: 2026-12-26T15:06:21+01:00
---
# I018 · Fixes from the third review of the new check

## Goal
No crash, no lost news, and a record check that is right with and without linked projects.

## Steps
- 2026-12-26T15:06:21+01:00 · review found 14 real bugs; all fixed, each with a test · 105 tests pass; affects every vegvord folder and kvit, whose sessions run these hooks

## Current state
All 14 findings fixed; the last review follows.

## Decisions
D008, D009

## Risks
none: a missed or needless reminder, no data

## Challenges
Known limits: a script that writes files without naming them, and unusual shell forms, can be missed.

## Bottlenecks
none: about 12 seconds for all tests

## Proposals for improvement
none: nothing new

## Evidence
`node --test tests/*.test.mjs` → tests 105, pass 105, fail 0; the eight newest real sessions: no crash, no request
