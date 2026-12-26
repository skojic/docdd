#!/usr/bin/env node
// Claude Code Stop hook for docdd.
// Keeps the session from ending while a record fails its check, or while files changed after the
// record that owns them was last updated. Which files:
//  - in the project the session runs in: every uncommitted file, and what this session committed;
//  - in linked projects (scripts/links.mjs) and other git worktrees: only what this session changed.
// What this session changed must be recorded by this session: another one writing in a shared record does not cover it.
// A project's owner is its own documentation/ record, else the record of its group. A project with
// neither is left alone, and so is any documentation/ folder without the marker.
// Without git, file times are compared (code-map.md paths if present, else the project minus hidden,
// dependency and build folders). Returns early when stop_hook_active is set, so it asks once and never loops.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, recordInfo, walkProject, parseCodeMap, openIterations, isIgnoredPath } from '../../scripts/tracking.mjs';
import { groupOf, git, projectName, checkouts } from '../../scripts/links.mjs';
import { sessionCalls } from './session.mjs';

// A commit this soon after the last record update is the commit of the work just recorded.
const COMMIT_GRACE_MS = 5 * 60e3;

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let input = {};
try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { process.exit(0); }
if (input.stop_hook_active) process.exit(0);

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const docs = (p) => path.join(p, 'documentation');
const hasRecord = (p) => !!p && fs.existsSync(docs(p)) && !!recordInfo(docs(p));
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

const cwd = real(input.cwd || process.cwd());
const group = groupOf(cwd);
const top = git(cwd, 'rev-parse', '--show-toplevel')?.trim();
const place = [cwd, top && real(top)].find(hasRecord) || group?.place || (top ? real(top) : cwd);
const session = sessionCalls(input.transcript_path, cwd);

// ---------- what is there ----------
// Uncommitted files, relative to the folder; null without git.
function uncommitted(folder) {
  const prefix = git(folder, 'rev-parse', '--show-prefix')?.trim();
  const out = prefix === undefined ? null : git(folder, 'status', '--porcelain', '-z', '--untracked-files=all', '--', '.');
  if (out === null) return null;
  const files = [];
  const entries = out.split('\0');
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i]) continue;
    if (!entries[i].endsWith('/')) files.push(entries[i].slice(3).slice(prefix.length)); // a folder here is another repository
    if (/^[RC]/.test(entries[i])) i++; // the old name follows
  }
  return files;
}
// Files of commits this session made in the folder, with the commit's time.
function committed(folder) {
  const log = git(folder, '-c', 'core.quotepath=off', 'log', '--no-merges', '--since=30.days', '--format=%x00%at', '--name-only', '--relative', '--', '.') || '';
  return log.split('\0').slice(1).flatMap((block) => {
    const [at, ...names] = block.split('\n').filter(Boolean);
    return session.committedAt(folder, Number(at) * 1000) ? names.map((name) => ({ name, at: Number(at) * 1000 })) : [];
  });
}
// When the record was last written. A checkout stamps files with the current time, so a file that is
// committed counts no later than the last commit of the record.
function recordTime(folder) {
  const open = uncommitted(folder);
  const last = open && Number(git(folder, 'log', '-1', '--format=%ct', '--', 'documentation')?.trim() || 0) * 1000;
  let t = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md')) t = Math.max(t, last && !open.includes(path.relative(folder, p)) ? Math.min(mtime(p), last) : mtime(p));
    }
  };
  walk(docs(folder));
  return t;
}
// since: when the record was last written by anyone; mine: when this session last wrote it.
// committedSince: the same for commits. In the record's own project a session may commit work that
// another one did and recorded, so there any update of the record counts.
function changedIn(folder, since, mine, committedSince, everything) {
  const own = hasRecord(folder);
  const counts = (f) => path.basename(f) !== '.DS_Store' && !(own && f.startsWith('documentation/'));
  const keep = (f) => {
    const t = mtime(path.join(folder, f));
    return counts(f) && ((t > mine && session.changed(folder, t)) || (everything && t > since));
  };
  const open = uncommitted(folder);
  if (open === null) {
    const files = [];
    const mapFile = path.join(docs(folder), 'code-map.md');
    const mapped = own && fs.existsSync(mapFile) ? parseCodeMap(fs.readFileSync(mapFile, 'utf8')).map((r) => r.Path).filter((p) => p && !isIgnoredPath(p)) : [];
    walkProject(folder, own ? docs(folder) : path.join(folder, '.none'), (file) => files.push(path.relative(folder, file)), mapped.length ? mapped : ['.']);
    return { how: ' (no git: compared file times)', files: files.filter(keep) };
  }
  const late = committed(folder).filter((c) => counts(c.name) && c.at > committedSince + COMMIT_GRACE_MS && mtime(path.join(folder, c.name)) > committedSince).map((c) => c.name);
  return { how: '', files: [...new Set([...open.filter(keep), ...late])] };
}

// ---------- which project belongs to which record ----------
const here = { name: projectName(group?.here || checkouts(place)[0]), folders: [place, ...checkouts(place).filter((c) => c !== place)] };
const siblings = (group?.projects || []).filter((p) => p !== group.here && !here.folders.includes(p)).map((p) => ({ name: projectName(p), folders: checkouts(p) }));
const all = [here, ...siblings];
session.tellApart(all.flatMap((p) => p.folders));
const owners = new Map(); // project that holds the record → projects recorded there
for (const project of all) {
  const owner = project.folders.some(hasRecord) ? project : all.find((p) => p.folders.includes(group?.record) && p.folders.some(hasRecord));
  if (owner) owners.set(owner, [...(owners.get(owner) || []), project]);
}

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const requests = [];
for (const [owner, projects] of owners) {
  // The copy of the record in use: where the session runs, or a worktree it wrote in, whichever is newer.
  const copies = owner.folders.filter(hasRecord).filter((f, i) => i === 0 || session.workedIn(f)).map((f) => ({ f, t: recordTime(f) })).sort((a, b) => b.t - a.t);
  const { f: root, t: since } = copies[0];
  const dir = docs(root);
  const mine = session.known ? session.recordedAt(owner.folders) : since;
  const changed = [];
  let how = '';
  for (const project of projects) {
    for (const folder of project.folders) {
      const everything = folder === place;
      const c = changedIn(folder, since, mine, project === owner ? Math.max(since, mine) : mine, everything);
      if (c.files.length) how ||= c.how;
      changed.push(...c.files.map((f) => (project === owner ? f : `${project.name}:${f}`)));
    }
  }
  const reasons = [];
  // A shared record in another project may be half-written by its own session: it is this one's concern only after work on it.
  const concerned = root === place || (owner === here && copies.length > 0) || changed.length > 0 || session.workedIn(dir);
  const result = concerned ? check(dir, 'hook') : { code: 0 };
  if (result.code === 1) reasons.push(`the record fails its check:\n${result.problems.slice(0, 15).map((p) => '- ' + p).join('\n')}`);
  if (changed.length) {
    const open = openIterations(dir);
    const files = `${changed.length} file(s) changed after the last record update${how} (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', ...' : ''})`;
    reasons.push(open.length
      ? `${files}: record the step in your iteration (in progress: ${open.join(', ')})`
      : `${files}, and no iteration is in progress: open one (tracking.mjs new iteration "<what it delivers>"), write its Goal, then record the step`);
    if (group && group.projects.length > 1) {
      reasons.push(`these projects are linked (${group.projects.map(projectName).join(', ')}): say in the step which of the others this change affects, or that it affects none, and check those it does. In Affects, write a path in a linked project as "- project:path"`);
    }
  }
  if (reasons.length) requests.push(`bring the record in ${dir} up to date (${skill}/SKILL.md):\n${reasons.join('\n')}\nThen run in ${root}: node ${skill}/scripts/tracking.mjs check`);
}
if (requests.length) console.log(JSON.stringify({ decision: 'block', reason: `docdd: before stopping, ${requests.join('\n\nAlso ')}` }));
