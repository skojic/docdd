---
id: I021
title: The Stop hook no longer takes files from a pull for the session's work
status: done
started: 2026-12-26T19:19:53+01:00
finished: 2026-12-26T19:20:35+01:00
---
# I021 · The Stop hook no longer takes files from a pull for the session's work

## Goal
A command that moves an own copy of a folder away and then pulls the same files from git is no longer taken for unrecorded work. Done when the session that showed it is quiet, and own changes in such a command are still reported.

## Steps
- 2026-12-26T19:20:35+01:00 · Files brought by a pull are left out of the session's work; new test · tried on the session that showed the fault

## Current state
In `adapters/claude-code/stop-hook.mjs`, a file does not count when a pull or a merge from `origin/` wrote it during the call, it is still as pulled, and no commit made during the call holds it.

## Decisions
none: a fault in the rule of D008, not a new choice

## Risks
none: when git's log does not show the pull, the hook asks as before

## Challenges
The hook dates files by their ctime, which a pull renews like any other write.

## Bottlenecks
none: nothing waited

## Proposals for improvement
none: nothing open

## Evidence
The transcript of the session that showed it: a request before, none after. The new test in `tests/stop-3.test.mjs` fails with the old hook and passes with the new one; all test files: fail 0. Not covered: `git pull --rebase`, and a squash merge made on GitHub during the same command, where the hook still asks.
