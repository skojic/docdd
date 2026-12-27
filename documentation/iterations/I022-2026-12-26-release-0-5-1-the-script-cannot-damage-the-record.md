---
id: I022
title: Release 0.5.1: the script cannot damage the record
status: in-progress
started: 2026-12-26T19:30:29+01:00
finished:
---
# I022 · Release 0.5.1: the script cannot damage the record

## Goal
<!-- fill: one or two sentences: what this iteration delivers and how we know it is done. -->

## Steps
- 2026-12-26T19:33:47+01:00 · Quotes, steps and titles are inserted literally; decide, supersede and finish refuse to overwrite; an unfinished iteration cannot be finished · new tests/safety.test.mjs
- 2026-12-26T19:33:47+01:00 · One writer at a time per repository, ids looked up in every worktree and unmerged branch, ids past 999, renumber · 9 of the 11 new tests fail on the old script, all 124 tests pass on the new one
- 2026-12-26T19:33:47+01:00 · Tests on GitHub for every pull request (Linux with Node 18 and 24, macOS) · not run before the pull request exists
- 2026-12-26T19:37:02+01:00 · Review round 1: two bugs in renumber fixed (headings that cite the old id are listed; rows below a blank line are not doubled) · a test for each, all tests pass
- 2026-12-26T19:39:27+01:00 · Review round 2: another table below the risks keeps its lines; only a copy of the record's own header is removed · new test, all tests pass
- 2026-12-27T08:08:16+01:00 · Review round 3: only the rows a table was read from are rewritten, so proposal rows in risks.md and risk rows in proposals.md stay · new test, all tests pass; the owner approved this fix and a fourth review

## Current state
<!-- fill: what works now, what does not, what is half-done. Facts a new session can act on. -->

## Decisions
<!-- fill: ids of decisions made or proposed in this iteration (D00N), or "none: <reason>". -->

## Risks
<!-- fill: ids of risks opened or changed (R00N), or "none: <reason>". -->

## Challenges
<!-- fill: what was hard or surprising, and what it cost. -->

## Bottlenecks
<!-- fill: what slowed the work or will slow the next iteration (waits, slow tests, missing access, unclear requirements). -->

## Proposals for improvement
<!-- fill: concrete changes to the product or the way of working, each one actionable. -->

## Evidence
<!-- fill: commands run and their results, test runs, commits, files. Quote the line that proves it. -->
