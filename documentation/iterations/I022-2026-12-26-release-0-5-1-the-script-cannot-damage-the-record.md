---
id: I022
title: Release 0.5.1: the script cannot damage the record
status: done
started: 2026-12-26T19:30:29+01:00
finished: 2026-12-27T08:16:06+01:00
---
# I022 · Release 0.5.1: the script cannot damage the record

## Goal
The commands can no longer damage the record they keep: words stay as said, nothing is overwritten or lost, no id is given twice. Done when each fault found on 2026-12-26 has a test that fails on 0.5.0, and a review finds no real bug.

## Steps
- 2026-12-26T19:33:47+01:00 · Quotes, steps and titles are inserted literally; decide, supersede and finish refuse to overwrite; an unfinished iteration cannot be finished · new tests/safety.test.mjs
- 2026-12-26T19:33:47+01:00 · One writer at a time per repository, ids looked up in every worktree and unmerged branch, ids past 999, renumber · 9 of the 11 new tests fail on the old script, all 124 tests pass on the new one
- 2026-12-26T19:33:47+01:00 · Tests on GitHub for every pull request (Linux with Node 18 and 24, macOS) · not run before the pull request exists
- 2026-12-26T19:37:02+01:00 · Review round 1: two bugs in renumber fixed (headings that cite the old id are listed; rows below a blank line are not doubled) · a test for each, all tests pass
- 2026-12-26T19:39:27+01:00 · Review round 2: another table below the risks keeps its lines; only a copy of the record's own header is removed · new test, all tests pass
- 2026-12-27T08:08:16+01:00 · Review round 3: only the rows a table was read from are rewritten, so proposal rows in risks.md and risk rows in proposals.md stay · new test, all tests pass; the owner approved this fix and a fourth review
- 2026-12-27T08:16:06+01:00 · Review round 4: the script no longer guesses which rows belong to the register; only the first table with its columns is read and rewritten, check names rows outside it, and a file that would lose something is refused · 130 tests pass; 2,187 random changes without damage, 60 writers at once all kept; the owner approved this change

## Current state
Quotes, titles and steps are kept as written. A decided decision, a finish time and an unfinished iteration are protected. One command writes at a time per repository. New ids skip those of other worktrees and unmerged branches, and go past 999; `renumber` repairs a duplicate after a merge. `risks.md` and `proposals.md` hold one register each, the first table with its columns; the rest of the file is never touched. Not done: the 0.6 plan (short reports, a size rule, decisions by the agent, path checks, privacy).

## Decisions
none: faults, not new choices; the owner approved the work, and the change of approach after review round 4

## Risks
none: nothing opened; a new answer to a challenge point still replaces the first one, as intended until now

## Challenges
Reviews 1 to 4 each found a real bug, the last three from repairs that guessed which stray table rows belong to the register. Reading exactly one table and refusing the rest ended that.

## Bottlenecks
The test files take as long as their slowest one: the slowest test moved to `tests/stop-4.test.mjs`.

## Proposals for improvement
none: the open ones are P004 to P008

## Evidence
`node --test tests/*.test.mjs`: pass 130, fail 0. `tests/safety.test.mjs` on the script of 0.5.0: 9 of its first 11 tests fail. The old and the new check give the same result on six records. Not tried: Windows, network disks, disks without hard links.
