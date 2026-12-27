---
id: I025
title: Release 0.5.1: the four findings of review 7
status: done
started: 2026-12-27T08:47:53+01:00
finished: 2026-12-27T08:47:53+01:00
---
# I025 · Release 0.5.1: the four findings of review 7

## Goal
The four findings of review 7 are fixed and release 0.5.1 is merged under D011.

## Steps
- 2026-12-27T08:47:53+01:00 · A mistyped status is repaired by decide; waiting for the lock takes longer than its age limit; the age is looked at again before a lock is removed; a split register past 999 gives no id twice · 140 tests pass

## Current state
Fixed; ready to merge when the tests pass on GitHub. Next: release 0.6, brief approved by the owner on 2026-12-27.

## Decisions
D011

## Risks
none: nothing opened

## Challenges
none: small fixes

## Bottlenecks
Seven reviews for one release; most later findings were in code written for earlier findings.

## Proposals for improvement
none: the open ones are P004 to P010

## Evidence
`node --test tests/*.test.mjs`: pass 140, fail 0. 16 processes at 154 abandoned locks: never two together. 2,163 random changes to risk files: no damage. Not tested: the narrow moment in which a new lock is empty; that fix was only read.
