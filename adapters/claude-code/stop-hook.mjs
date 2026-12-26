#!/usr/bin/env node
// Claude Code Stop hook for docdd.
// Acts where the project has a docdd record (documentation/README.md carries the marker), or where the
// project is linked to one that has (scripts/links.mjs). It keeps the session from ending while
// (a) `tracking.mjs check` fails, or (b) files changed after the newest documentation file: in this
// project, or in a linked one that this session worked in. When no iteration is in progress it asks
// for one to be opened, since a step has nowhere to go.
// Changes are the uncommitted files plus the files of recent commits, or file times without git
// (code-map.md paths if present, else the project minus hidden, dependency and build folders).
// Git worktrees of these projects count too, when this session worked in them.
// Any other documentation/ folder is left alone. Returns early when stop_hook_active is set,
// so it asks once per stop and never loops.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, recordInfo, walkProject, parseCodeMap, openIterations, isIgnoredPath } from '../../scripts/tracking.mjs';
import { groupOf, git, projectName, checkouts } from '../../scripts/links.mjs';

// A commit this soon after the last record update is the commit of the work just recorded.
const COMMIT_GRACE_MS = 5 * 60e3;
const isNoise = (f) => path.basename(f) === '.DS_Store';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let input = {};
try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { process.exit(0); }
if (input.stop_hook_active) process.exit(0);

const cwd = input.cwd || process.cwd();
const hasRecord = (r) => !!r && fs.existsSync(path.join(r, 'documentation')) && !!recordInfo(path.join(r, 'documentation'));
const group = groupOf(cwd);
const cwdTop = git(cwd, 'rev-parse', '--show-toplevel')?.trim() || group?.here || cwd;
const here = [cwd, cwdTop].find(hasRecord) || cwdTop;
const mainRoot = hasRecord(here) ? here : group?.record;
if (!hasRecord(mainRoot)) process.exit(0);

// What the session did, from its tool calls: another session's work in a linked project is not this one's to record.
const calls = (() => {
  try {
    return fs.readFileSync(input.transcript_path, 'utf8').split('\n').filter((l) => l.includes('"tool_use"')).flatMap((l) => {
      try { return (JSON.parse(l).message?.content || []).filter((c) => c.type === 'tool_use').map((c) => JSON.stringify(c.input)); } catch { return []; }
    }).join('\n');
  } catch { return null; }
})();
const workedIn = (project) => {
  if (calls === null) return true;
  const name = path.basename(project).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`/${name}(?![\\w-])`).test(calls);
};

const same = (a, b) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return a === b; } };
const newestDocIn = (r) => {
  let t = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.md')) t = Math.max(t, fs.statSync(p).mtimeMs); } };
  walk(path.join(r, 'documentation'));
  return t;
};
// The record may be updated in a worktree of its project: the freshest copy this session worked in counts.
const records = [mainRoot, ...checkouts(mainRoot).filter((c) => !same(c, mainRoot) && hasRecord(c) && workedIn(c))];
const root = records.map((r) => ({ r, t: newestDocIn(r) })).sort((x, y) => y.t - x.t)[0].r;
const dir = path.join(root, 'documentation');
const newestDoc = newestDocIn(root);

const reasons = [];
const result = check(dir, 'hook');
if (result.code === 1) reasons.push(`the record fails its check:\n${result.problems.slice(0, 15).map((p) => '- ' + p).join('\n')}`);

const newer = (file) => { try { return fs.statSync(file).mtimeMs > newestDoc; } catch { return false; } };

function changedIn(project) {
  const status = git(project, '-c', 'core.quotepath=off', 'status', '--porcelain', '--untracked-files=all', '--', '.');
  if (status === null) {
    // Not a git repository: compare file times instead of skipping the freshness check.
    const files = [];
    const mapFile = path.join(project, 'documentation', 'code-map.md');
    const mapped = fs.existsSync(mapFile) ? parseCodeMap(fs.readFileSync(mapFile, 'utf8')).map((r) => r.Path).filter((p) => p && !isIgnoredPath(p)) : [];
    walkProject(project, path.join(project, 'documentation'), (file, st) => { if (st.mtimeMs > newestDoc) files.push(path.relative(project, file)); }, mapped.length ? mapped : ['.']);
    return { how: ' (no git: compared file times)', files: files.filter((f) => !isNoise(f)) };
  }
  const files = new Set(status.split('\n').filter(Boolean).map((l) => l.slice(3).split(' -> ').pop().replace(/^"|"$/g, '')));
  // Work that was committed before the session stops still needs its step. File times alone would
  // mislead here: switching a branch rewrites them.
  const log = git(project, '-c', 'core.quotepath=off', 'log', '--no-merges', '--since=30.days', '--format=%x00%at', '--name-only') || '';
  for (const block of log.split('\0').slice(1)) {
    const [at, ...names] = block.split('\n').filter(Boolean);
    if (Number(at) * 1000 > newestDoc + COMMIT_GRACE_MS) names.forEach((n) => files.add(n));
  }
  return { how: '', files: [...files].filter((f) => !f.startsWith('documentation/') && !isNoise(f) && newer(path.join(project, f))) };
}

const mainOf = (p) => checkouts(p)[0];
const recordProject = mainOf(root);
const own = mainOf(here);
const projects = [own, ...(group?.projects || []).filter((p) => !same(p, own) && (same(p, recordProject) || !hasRecord(p)))];
const changed = [];
const linked = [];
let how = '';
for (const project of projects) {
  for (const place of checkouts(project)) {
    if (!same(place, cwdTop) && !workedIn(place)) continue;
    const c = changedIn(place);
    if (!c.files.length) continue;
    how ||= c.how;
    const isRecordProject = same(project, recordProject);
    if (!isRecordProject) linked.push(projectName(project));
    changed.push(...c.files.map((f) => (isRecordProject ? f : `${projectName(project)}:${f}`)));
  }
}
if (changed.length) {
  const open = openIterations(dir);
  const files = `${changed.length} file(s) changed after the last record update${how} (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', ...' : ''})`;
  reasons.push(open.length
    ? `${files}: record the step in your iteration (in progress: ${open.join(', ')})`
    : `${files}, and no iteration is in progress: open one (tracking.mjs new iteration "<what it delivers>"), write its Goal, then record the step`);
  if (group && group.projects.length > 1) {
    reasons.push(`these projects are linked (${group.projects.map(projectName).join(', ')}): say in the step which of the others this change affects, or that it affects none, and check those it does${linked.length ? '. In Affects, write a path in a linked project as "- project:path"' : ''}`);
  }
}

if (!reasons.length) process.exit(0);
const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
console.log(JSON.stringify({
  decision: 'block',
  reason: `docdd: before stopping, bring the record in ${dir} up to date (${skill}/SKILL.md):\n${reasons.join('\n')}\nThen run in ${root}: node ${skill}/scripts/tracking.mjs check`,
}));
