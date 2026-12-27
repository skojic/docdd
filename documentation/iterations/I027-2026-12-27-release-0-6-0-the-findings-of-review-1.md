---
id: I027
title: Release 0.6.0: the findings of review 1
status: done
started: 2026-12-27T09:00:17+01:00
finished: 2026-12-27T09:00:17+01:00
---
# I027 · Release 0.6.0: the findings of review 1

## Goal
The nine findings of the first review of release 0.6.0 are fixed, with their relatives elsewhere in the code.

## Steps
- 2026-12-27T09:00:17+01:00 · Agent decisions stay listed until a report has shown them; a written report is never replaced; privacy asks about the repository pushed to, says when it does not know, and looks into the commits; comment marks hide no fix or step; renumber reads the fixes · 152 tests pass

## Current state
All fixed. The owner approved the merge if nothing blocks: nothing that loses or garbles the record, works worse than 0.5.1, or lets private details pass where a warning is promised.

## Decisions
D012, D013

## Risks
none: nothing opened

## Challenges
A warning that is silent when it cannot know reads as all clear; it now says so.

## Bottlenecks
none: nothing waited

## Proposals for improvement
none: the open ones are P004, P005, P006, P008, P009 and P010

## Evidence
`node --test tests/*.test.mjs`: pass 152, fail 0. On copies of three real records check passes and the metrics are those of 0.5.1. The visibility tests use stand-ins for gh and ssh; the real gh was asked only about this repository.
