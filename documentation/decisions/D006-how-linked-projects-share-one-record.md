---
id: D006
title: How linked projects share one record
status: accepted
proposed: 2026-12-26T13:58:25+01:00
decided: 2026-12-26T13:58:25+01:00
decided_by: Srdjan Kojic
recorded_after: true
---
# D006 · How linked projects share one record

## Question
How does a session learn that its change affects another repository, and where is that recorded?

## Option A
A group list outside the repositories, one shared record, hooks at session start, prompt and stop.
- Why it would be better: works from any member, also those without a record; new siblings join by name.
- What could go wrong: the list exists only on this machine.

## Option B
A record in every repository, cross-referenced by hand.
- Why it would be better: each repository stands alone.
- What could go wrong: nothing makes a session look next door.

## Recommendation
Option A. vegvord already keeps the record for vegvord-bots, but its decisions had to say "none: the code is in vegvord-bots".

## Human decision
> Build record we should be aware changes in all projects if they are conected, in any vegvord folder or repo if a change happens that affects other repositories and they should be aware.

— Srdjan Kojic, 2026-12-26T13:58:25+01:00 · recorded after the decision was made; the quote is the words that show it

## Affects
- scripts/links.mjs
- scripts/tracking.mjs
- adapters/claude-code/stop-hook.mjs
- adapters/claude-code/linked-projects-hook.mjs

## Consequences
The words set the goal; Option A is the agent's design, open to change. Affects takes project:path.
