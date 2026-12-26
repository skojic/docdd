---
id: I020
title: Two blocking bugs and one needless request fixed; merge without another review
status: done
started: 2026-12-26T15:27:46+01:00
finished: 2026-12-26T15:27:46+01:00
---
# I020 · Two blocking bugs and one needless request fixed; merge without another review

## Goal
docdd merged with no known blocking bug.

## Steps
- 2026-12-26T15:27:46+01:00 · the review of the last fixes found 7 bugs, 2 of them blocking; those 2 and the request about other sessions' files fixed, each with a test that fails on the old code · 112 tests pass; affects every vegvord folder and kvit, whose sessions run these hooks

## Current state
Fixed. The owner agreed ("yes") to merge these three fixes without another review when all tests pass.

## Decisions
D008, D009

## Risks
none: a missed or needless message, or a failed check, no data

## Challenges
Known limits, left on purpose: a change through a glob over several worktrees, and a deleted file in a folder named worktrees, are missed; an own quiet commit whose message has escapes or a wrapped first paragraph is shown as news; after a worktree inside the project is removed, a subfolder or file whose name starts its branch name can be taken for the project.

## Bottlenecks
The tests took 36 to 38 seconds this time, 13 before; one test depended on speed and was corrected.

## Proposals for improvement
none: nothing new

## Evidence
`node --test tests/*.test.mjs` → tests 112, pass 112, fail 0, twice; both new tests fail on the previous code
