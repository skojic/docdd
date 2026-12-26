---
id: I017
title: Fixes from the second review of the new check
status: done
started: 2026-12-26T14:58:21+01:00
finished: 2026-12-26T14:58:22+01:00
---
# I017 · Fixes from the second review of the new check

## Goal
Reading a command wrongly can no longer make a false request or stop the hook.

## Steps
- 2026-12-26T14:58:21+01:00 · review found 17 real bugs, among them a crash and a slow loop; all fixed; what a command says it wrote is now checked against the files · 95 tests pass; affects every vegvord folder and kvit, whose sessions run this hook

## Current state
All 17 findings fixed; third and last review follows.

## Decisions
D008

## Risks
none: a missed or needless reminder, no data

## Challenges
A command text is only a claim. A path counts when the file changed since the command began, or git knew it and it is gone.

## Bottlenecks
The test files start many git processes: 20 to 31 seconds in all.

## Proposals for improvement
none: nothing new

## Evidence
`node --test tests/*.test.mjs` → tests 95, pass 95, fail 0; the eight newest real sessions: no crash, no false request, 1.3 to 3.2 seconds each
