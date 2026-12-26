#!/usr/bin/env node
// Claude Code SessionStart and UserPromptSubmit hook for docdd: news from linked projects (scripts/links.mjs).
// At the start: which projects are linked, where their record is, and what happened there lately.
// At each prompt: only commits made in a linked project since the last look, by someone other than this session.
// Prints nothing where no group applies or nothing is new.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { groupOf, git, projectName } from '../../scripts/links.mjs';
import { recordInfo, openIterations } from '../../scripts/tracking.mjs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let input = {};
try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { process.exit(0); }
const group = groupOf(input.cwd || process.cwd());
if (!group || group.projects.length < 2) process.exit(0);

const start = input.hook_event_name !== 'UserPromptSubmit';
const stateDir = process.env.DOCDD_STATE || path.join(os.homedir(), '.claude', 'state', 'linked-projects');
const stateFile = path.join(stateDir, `${String(input.session_id || 'none').replace(/[^\w-]/g, '')}.json`);
fs.mkdirSync(stateDir, { recursive: true });
let seen = null;
try { seen = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first look */ }

const others = group.projects.filter((p) => p !== group.here);
const commits = (project, n) => (git(project, 'log', '--branches', '--no-merges', `-${n}`, '--since=14.days', '--date=format:%Y-%m-%d %H:%M', '--format=%H%x09%ad%x09%s') || '')
  .split('\n').filter(Boolean).map((l) => { const [sha, date, subject] = l.split('\t'); return { sha, date, subject }; });

const found = Object.fromEntries(others.map((p) => [p, commits(p, 20)]));
const heads = Object.fromEntries(others.map((p) => [p, found[p].map((c) => c.sha)]));
const show = (c) => `  - ${c.date} ${c.subject.slice(0, 120)}`;
const out = [];

if (start || !seen) {
  out.push(`Linked projects ("${group.name}"): a change in one can affect the others. Check them before and after a change, and say which are affected.`);
  const dir = path.join(group.record, 'documentation');
  if (fs.existsSync(dir) && recordInfo(dir)) {
    out.push(`Their shared build record: ${dir} (kept with the docdd skill; in progress: ${openIterations(dir).join(', ') || 'none'}). Work in any of these projects is recorded there, unless the project has its own record.`);
  }
  for (const p of others) {
    const dirty = (git(p, 'status', '--porcelain') || '').split('\n').filter((l) => l && !l.endsWith('.DS_Store')).length;
    out.push(`- ${projectName(p)} (${p})${dirty ? `: ${dirty} uncommitted file(s)` : ''}`);
    out.push(...found[p].slice(0, 3).map(show));
  }
} else {
  let transcript = null;
  const mine = (sha) => { // this session's own commit: git printed its short id into the transcript
    if (transcript === null) try { transcript = fs.readFileSync(input.transcript_path, 'utf8'); } catch { transcript = ''; }
    return transcript.includes(sha.slice(0, 7));
  };
  for (const p of others) {
    if (!seen[p]) continue;
    const fresh = found[p].filter((c) => !seen[p].includes(c.sha) && !mine(c.sha));
    if (fresh.length) out.push(`- ${projectName(p)} (${p}):`, ...fresh.slice(0, 5).map(show));
  }
  if (out.length) out.unshift('New commits in linked projects since your last message, not made by this session. Check whether they affect the current work:');
}

fs.writeFileSync(stateFile, JSON.stringify(heads));
if (start) for (const f of fs.readdirSync(stateDir)) { // sessions long gone
  const p = path.join(stateDir, f);
  try { if (Date.now() - fs.statSync(p).mtimeMs > 14 * 864e5) fs.unlinkSync(p); } catch { /* another session removed it */ }
}
if (out.length) console.log(out.join('\n'));
