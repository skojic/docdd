---
id: I028
title: Release 0.6.0: the findings of review 2
status: done
started: 2026-12-27T09:09:26+01:00
finished: 2026-12-27T09:09:26+01:00
---
# I028 · Release 0.6.0: the findings of review 2

## Goal
The fourteen findings of the second review of release 0.6.0 are fixed, by removing their causes where several share one.

## Steps
- 2026-12-27T09:09:26+01:00 · A file for each small fix; privacy compares the text with what the remote pushed to holds, also in merges, other files and a record of its own; a rejected agent decision gives back what it replaced; a human's quote is never the agent's; only a written report counts as shown; steps may name files that are gone · 160 tests pass

## Current state
All fixed. One more review follows; it is the last one the owner's rules allow before asking.

## Decisions
D012, D013

## Risks
none: nothing opened

## Challenges
One shared file for small fixes needed a merge that keeps both sides, and that brought corrected lines back. A file for each fix needs no such merge.

## Bottlenecks
none: nothing waited

## Proposals for improvement
none: the open ones are P004, P005, P006, P008, P009 and P010

## Evidence
`node --test tests/*.test.mjs`: pass 160, fail 0. 2,067 random changes left no damaged record. On copies of three real records check passes and no earlier metric changed. The answers of gh and ssh are stand-ins in the tests.
