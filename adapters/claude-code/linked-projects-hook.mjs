#!/usr/bin/env node
// Claude Code SessionStart and UserPromptSubmit hook for docdd: news from linked projects (scripts/links.mjs).
// At the start: which projects are linked, where their record is, and what happened there lately.
// At each prompt, and when a session starts again: commits made in a linked project since the last look, by someone other than this session.
// Prints nothing where no group applies or nothing is new.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { groupOf, git, gitWith, projectName, checkouts, readLinks } from '../../scripts/links.mjs';
import { recordInfo, openIterations } from '../../scripts/tracking.mjs';
import { sessionCalls, committedAt } from './session.mjs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let input = {};
try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { process.exit(0); }
const start = input.hook_event_name !== 'UserPromptSubmit';
const { problem } = readLinks();
if (start && problem) console.log(`Linked projects: ${problem}`);
const group = groupOf(input.cwd || process.cwd());
if (!group || group.projects.length < 2) process.exit(0);

const stateDir = process.env.DOCDD_STATE || path.join(os.homedir(), '.claude', 'state', 'linked-projects');
const stateFile = path.join(stateDir, `${String(input.session_id || 'none').replace(/[^\w-]/g, '')}.json`);
fs.mkdirSync(stateDir, { recursive: true });
let seen = null;
try { seen = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first look */ }

const others = group.projects.filter((p) => p !== group.here);
const lines = (out) => (out || '').split('\n').filter(Boolean);
const commits = (project, ...range) => lines(git(project, 'log', '--branches', '--no-merges', '--format=%ct%x09%s', ...range, '--', '.'))
  .map((l) => { const [at, subject] = l.split('\t'); return { at: at * 1000, subject }; });
// Where the branches are now. New commits are those no branch had at an earlier look, so deleting a branch is no news.
const tips = Object.fromEntries(others.map((p) => [p, lines(git(p, 'for-each-ref', '--format=%(objectname)', 'refs/heads'))]));
const stamp = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60e3).toISOString().slice(0, 16).replace('T', ' ');
const show = (c) => `  - ${stamp(c.at)} ${c.subject.slice(0, 120)}`;
const out = [];

if (start || !seen) {
  out.push(`Linked projects ("${group.name}"): a change in one can affect the others. Check them before and after a change, and say which are affected.`);
  const dir = path.join(group.record, 'documentation');
  if (fs.existsSync(dir) && recordInfo(dir)) {
    out.push(`Their shared build record: ${dir} (kept with the docdd skill; in progress: ${openIterations(dir).join(', ') || 'none'}). Work in any of these projects is recorded there, unless the project has its own record.`);
  }
  for (const p of others) {
    const dirty = (git(p, 'status', '--porcelain', '--', '.') || '').split('\n').filter((l) => l && !l.endsWith('.DS_Store')).length;
    out.push(`- ${projectName(p)} (${p})${dirty ? `: ${dirty} uncommitted file(s)` : ''}`);
    out.push(...commits(p, '-3', '--since=14.days').map(show));
  }
}
if (seen) {
  const news = [];
  let session = null;
  for (const p of others) {
    if (!seen[p]) { seen[p] = []; continue; } // joined the group after the first look
    if (tips[p].every((sha) => seen[p].includes(sha))) continue;
    // Git forgets deleted branches after a while; asking about a forgotten commit would fail.
    const known = lines(gitWith(seen[p].join('\n'), p, 'cat-file', '--batch-check')).filter((l) => / commit /.test(l)).map((l) => l.split(' ')[0]);
    session ||= sessionCalls(input.transcript_path, input.cwd || process.cwd());
    const folders = checkouts(p);
    const fresh = commits(p, '--not', ...known).filter((c) => !committedAt(session, c.at, folders));
    if (fresh.length) news.push(`- ${projectName(p)} (${p}):`, ...fresh.slice(0, 5).map(show), ...(fresh.length > 5 ? [`  - and ${fresh.length - 5} more: git -C '${p}' log --branches -${fresh.length}`] : []));
  }
  if (news.length) out.push('New commits in linked projects since your last message, not made by this session. Check whether they affect the current work:', ...news);
}

fs.writeFileSync(stateFile, JSON.stringify({
  ...seen, // also the project the session is in now: it may move on and look back
  ...Object.fromEntries(others.map((p) => [p, [...new Set([...tips[p], ...(seen?.[p] || []).slice(0, 500)])]])),
}));
if (start) for (const f of fs.readdirSync(stateDir)) { // sessions long gone
  const p = path.join(stateDir, f);
  try { if (Date.now() - fs.statSync(p).mtimeMs > 14 * 864e5) fs.unlinkSync(p); } catch { /* another session removed it */ }
}
if (out.length) console.log(out.join('\n'));
