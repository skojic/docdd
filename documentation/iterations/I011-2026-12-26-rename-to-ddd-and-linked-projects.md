---
id: I011
title: Rename to ddd and linked projects
status: done
started: 2026-12-26T13:58:24+01:00
finished: 2026-12-26T13:58:25+01:00
---
# I011 · Rename to ddd and linked projects

## Goal
The skill is called ddd, and a change in one linked project is noticed and recorded for the others. Done when all tests and the existing records pass.

## Steps
- 2026-12-26T13:58:25+01:00 · renamed to ddd 0.5.0, old marker still valid, folder moved with a link at the old path · five real records pass check
- 2026-12-26T13:58:25+01:00 · linked projects: scripts/links.mjs, news hook, stop hook covers linked projects and committed work, Affects takes project:path · 47 tests pass

## Current state
Both work and are registered for every Claude account on this Mac. Uncommitted, on branch rename-to-ddd. The GitHub repository still has the old name.

## Decisions
D005, D006

## Risks
none: no new risk beyond the consequences noted in the decisions

## Challenges
Branch switches rewrite file times, so committed work is judged by author date with a five-minute grace.

## Bottlenecks
none: nothing waited

## Proposals for improvement
See proposals.md, added in this iteration.

## Evidence
`node --test tests/*.test.mjs` → tests 47, pass 47, fail 0
