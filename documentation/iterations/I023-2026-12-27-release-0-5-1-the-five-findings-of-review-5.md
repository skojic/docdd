---
id: I023
title: Release 0.5.1: the five findings of review 5
status: done
started: 2026-12-27T08:33:25+01:00
finished: 2026-12-27T08:33:25+01:00
---
# I023 · Release 0.5.1: the five findings of review 5

## Goal
The five findings of review 5 are fixed, each with a test, and pull request 3 can be merged under D010.

## Steps
- 2026-12-27T08:33:25+01:00 · One process at a time removes an abandoned lock; decide, finish and supersede complete what was set by hand; renumber lists rows and headings elsewhere; blank words are refused; status, report and metrics name rows they could not read · 135 tests pass

## Current state
All five are fixed. Release 0.5.1 is ready for its last review.

## Decisions
D010

## Risks
none: nothing opened

## Challenges
I022 tested the tables hard and the code around them too little: a refusal that protects a record must not also block its repair.

## Bottlenecks
none: nothing waited

## Proposals for improvement
none: the open ones are P004 to P008

## Evidence
`node --test tests/*.test.mjs`: pass 135, fail 0. 16 processes at 188 abandoned locks: never two together; the same race on the commit before: once in 194. 2,198 random changes to risk files: no damage. Check, status and metrics are the same as 0.5.0 on six real records. Not tried: Windows, network disks.
