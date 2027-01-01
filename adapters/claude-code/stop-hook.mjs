#!/usr/bin/env node
// Claude Code Stop hook for docdd. Asks once, before the session ends, when
//  (a) the project's record fails `tracking.mjs check`;
//  (b) the project has uncommitted files newer than its newest documentation file (file times without git:
//      code-map.md paths if present, else the project minus hidden, dependency and build folders); or
//  (c) this session wrote files in a project, or in one linked to it (scripts/links.mjs), after it last
//      wrote the record that owns that project: its own documentation/, else the one of its group.
// (c) starts from the session's own calls (session.mjs), so it holds after commits, merges and in git
// worktrees; a path from a shell command counts only when the file really changed since the command began. A step
// written by a script of the session's own counts once a commit of this session holds it.
// It may ask when there was nothing worth recording; the answer is then one step saying so.
// Projects without a record of their own or of a group, and documentation/ folders without the marker, are
// left alone. Returns early when stop_hook_active is set, so it never loops.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check, recordInfo, walkProject, parseCodeMap, openIterations, isIgnoredPath } from '../../scripts/tracking.mjs';
import { groupOf, git, gitEnv, projectName, checkouts, inside } from '../../scripts/links.mjs';
import { sessionCalls, madeBy, homeOf, real, NOWHERE } from './session.mjs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let input = {};
try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { process.exit(0); }
if (input.stop_hook_active) process.exit(0);

const docs = (p) => path.join(p, 'documentation');
const hasRecord = (p) => !!p && fs.existsSync(docs(p)) && !!recordInfo(docs(p));

const cwd = homeOf(input.cwd || process.cwd(), input.transcript_path);
const group = groupOf(cwd);
const top = git(cwd, 'rev-parse', '--show-toplevel')?.trim();
const place = [cwd, top && real(top)].find(hasRecord) || group?.place || (top ? real(top) : cwd);

// ---------- the projects and the record that owns each ----------
// A folder inside a member may have its own record; the member is then a project of its own.
const ownFolders = [...new Set([place, ...checkouts(place)])];
const stands = !!group && (place === group.place || ownFolders.includes(group.here));
const own = { name: projectName(stands ? group.here : ownFolders.at(ownFolders.length > 1 ? 1 : 0)), member: stands ? group.here : place, folders: ownFolders };
const projects = [own, ...(group?.projects || []).filter((p) => p !== own.member && !ownFolders.includes(p)).map((p) => ({ name: projectName(p), member: p, folders: checkouts(p) }))];
for (const p of projects) p.record = p.folders.some(hasRecord) ? p : projects.find((o) => group && (o.member === group.recordOf(p.member) || o.folders.includes(group.recordOf(p.member))) && o.folders.some(hasRecord));
if (!projects.some((p) => p.record)) process.exit(0);

// ---------- (c) what this session wrote, and whether it recorded it afterwards ----------
const session = sessionCalls(input.transcript_path, cwd);
const { calls, worktrees } = session;
// The project and folder a written path lies in; the deepest folder wins, as a worktree may lie inside a checkout.
function locate({ path: p, prefix }) {
  const places = projects.flatMap((project) => project.folders.map((folder) => ({ project, folder })));
  // Worktrees that were removed after the merge: known from the command that made them, else by their place,
  // a folder in worktrees/ or .worktrees/, inside the project or named <project>-<branch>.
  for (const w of worktrees) {
    const project = places.find((x) => inside(w.from, x.folder))?.project;
    if (project && !places.some((x) => x.folder === w.path)) places.push({ project, folder: w.path });
  }
  const segments = p.split(path.sep);
  const n = segments.findIndex((x, i) => /^\.?worktrees$/.test(x) && i + 1 < segments.length && !fs.existsSync(segments.slice(0, i + 2).join(path.sep))) + 1;
  if (n > 0) {
    const folder = segments.slice(0, n + 1).join(path.sep);
    const project = places.filter((x) => inside(folder, x.folder)).sort((a, b) => b.folder.length - a.folder.length)[0]?.project
      || [...projects].sort((a, b) => b.name.length - a.name.length).find((x) => projectName(segments[n]).startsWith(`${x.name}-`));
    if (project && !places.some((x) => x.folder === folder)) places.push({ project, folder });
  }
  const found = places.filter((x) => inside(p, x.folder)).sort((a, b) => b.folder.length - a.folder.length)[0];
  if (found) return [{ ...found, file: path.relative(found.folder, p) }];
  return prefix ? places.filter((x) => x.folder.startsWith(p)).map((x) => ({ ...x, file: '' })) : [];
}
// Whether what a command's text says it wrote is so. Files change their ctime when written, moved or given
// other rights; a later change keeps it true. In a folder or behind a glob, only changes during the call count.
const listed = new Map();
const ctime = (p) => { try { return fs.lstatSync(p).ctimeMs; } catch { return 0; } };
// Files that a pull (or a merge from origin) wrote during the call, and that are still as it left them: git's
// work, even when the command names their folder, for example because it moved an own copy out of the way first.
// A file in a commit made during the call stays the session's.
const pulls = new Map();
function pulledIn(call, folder) {
  if (!pulls.has(folder)) {
    const log = (git(folder, 'log', '-g', '-200', '--no-show-signature', '--date=unix', '--format=%H %gd %gs', 'HEAD') || '').split('\n').map((l) => l.match(/^(\w+) HEAD@\{(\d+)\} (.*)$/)).filter(Boolean);
    pulls.set(folder, log.flatMap(([, to, at, what], i) => (log[i + 1] && /^(?:pull\b.*|merge origin\/.*): (?:Fast-forward|Merge made)/.test(what) ? [{ from: log[i + 1][1], to, at: at * 1000 }] : [])));
  }
  const files = new Set();
  const names = (...a) => git(folder, ...a)?.split('\0').map((f) => f.trim()).filter(Boolean);
  for (const { from, to, at } of pulls.get(folder)) {
    if (at < call.from - 1000 || at > call.to + 1000) continue;
    const brought = names('diff', '--name-only', '--no-renames', '--relative', '-z', from, to);
    const changed = names('diff', '--name-only', '--no-renames', '--relative', '-z', to);
    const made = names('log', '--no-show-signature', `--since=${new Date(Math.floor(call.from / 1000) * 1000).toISOString()}`, '--name-only', '--no-renames', '--relative', '-z', '--format=', `${from}..${to}`);
    if (!brought || !changed || !made) continue;
    const not = new Set([...changed, ...made]);
    for (const f of brought) if (!not.has(f)) files.add(f);
  }
  return files;
}
function changedBy(call, w, { project, folder, file }) {
  if (call.file) return true;
  const known = (d) => !!git(d, 'log', '--all', '-1', '--format=%h', '--', file);
  if (!fs.existsSync(folder)) return !!file && !w.guess && known(project.folders[0]); // a worktree that is gone
  const from = call.from - 1000;
  const target = path.join(folder, file);
  if (!w.prefix && fs.existsSync(target) && !fs.statSync(target).isDirectory()) return ctime(target) >= from && !pulledIn(call, folder).has(file);
  if (w.guess) return false;
  if (!w.prefix && !fs.existsSync(target)) return known(folder); // deleted: work when git knew it
  if (!listed.has(folder)) {
    let files = git(folder, 'ls-files', '-z', '-co', '--exclude-standard')?.split('\0').filter(Boolean);
    if (!files) walkProject(folder, docs(folder), (f) => (files ||= []).push(path.relative(folder, f)));
    listed.set(folder, (files || []).map((f) => [f, ctime(path.join(folder, f))]));
  }
  const during = listed.get(folder).filter(([f, t]) => (w.prefix ? f.startsWith(file) : !file || inside(f, file)) && t >= from && t <= call.to + 2000);
  if (!during.length) return false;
  const pulled = pulledIn(call, folder);
  return during.some(([f]) => !pulled.has(f));
}
// A failed command may have recorded before its later part failed: then the record changed meanwhile.
function recordTouched(call, folder) {
  let hit = false;
  const walk = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.md')) { const t = ctime(p); hit ||= t >= call.from - 1000 && t <= call.to + 1000; } } } catch { /* gone */ } };
  walk(docs(folder));
  return hit;
}

// Build output and local settings are no work, unless git tracks them.
const LOCAL = /^\.(?:env|dev\.vars)(?!.*\.(?:example|sample|template)$)(?:\..*)?$/;
const tracked = (folder, file) => !!(fs.existsSync(folder) && git(folder, 'ls-files', '--', file));
const isWork = ({ project, folder, file }) => path.basename(file) !== '.DS_Store'
  && ((!isIgnoredPath(file) && !LOCAL.test(path.basename(file))) || tracked(folder, file) || tracked(project.folders[0], file));

// A command may record through a script of the session's own that calls tracking.mjs; its text does not show what
// was recorded, or where. Git does: a commit this session made adds a step or a fix dated while that command ran.
const callsDocdd = new Map();
function runsDocdd(file) {
  if (!callsDocdd.has(file)) {
    let text = '';
    try { if (fs.statSync(file).size < 1e6) text = fs.readFileSync(file, 'utf8'); } catch { /* gone: nothing known */ }
    callsDocdd.set(file, /\btracking\.mjs\b/.test(text));
  }
  return callsDocdd.get(file);
}
function stepsInCommits() {
  const found = new Map(); // call → the records it wrote, { project, folder, sure }
  const scripted = calls.filter((c) => c.runs.some(runsDocdd));
  if (!scripted.length) return found;
  const since = new Date(Math.floor(scripted[0].from / 1000) * 1000).toISOString();
  for (const project of projects.filter((p) => p.record === p)) {
    const folders = project.folders.filter((f) => fs.existsSync(f));
    if (!folders.length) continue;
    const ask = (...a) => git(folders[0], ...a) || '';
    const log = ask('log', '--no-show-signature', '--no-merges', '--branches', '--remotes', `--since=${since}`, '--format=%H %ct %s', '--', 'documentation/iterations', 'documentation/fixes');
    for (const [, hash, at, subject] of log.split('\n').map((l) => l.match(/^(\w+) (\d+) (.*)$/)).filter(Boolean)) {
      if (!madeBy(session, { hash, subject, at: at * 1000 }, project.folders)) continue;
      const added = ask('show', '--no-show-signature', '--no-color', '--no-ext-diff', '--format=', '--unified=0', hash, '--', 'documentation/iterations', 'documentation/fixes');
      // The copy of the record that holds the commit; the main one once it is merged.
      const folder = folders.find((f) => hasRecord(f) && git(f, 'merge-base', '--is-ancestor', hash, 'HEAD') !== null) || folders[0];
      for (const [, when] of added.matchAll(/^\+- (\d{4}-\S+) · /gm)) {
        const t = Date.parse(when); // whole seconds
        for (const call of scripted) if (t >= Math.floor(call.from / 1000) * 1000 && t <= call.to) found.set(call, [...(found.get(call) || []), { project, folder, sure: true }]);
      }
    }
  }
  return found;
}

const pending = new Map(projects.map((p) => [p, new Set()]));
const recorded = new Map(); // project with a record → folder of the copy this session wrote last, and when
const waits = () => [...pending.values()].some((files) => files.size);
readCalls(new Map());
if (waits()) { // only then is git worth asking
  for (const files of pending.values()) files.clear();
  recorded.clear();
  readCalls(stepsInCommits());
}
function readCalls(steps) {
  for (const call of calls) {
    const wrote = call.writes.flatMap((w) => locate(w).filter((x) => changedBy(call, w, x)));
    for (const w of wrote) {
      const { project, file } = w;
      if (project.record === project && inside(file, 'documentation')) continue;
      if (!isWork(w)) continue;
      pending.get(project).add(file || '.');
    }
    const notes = [
      ...wrote.filter((w) => w.project.record === w.project && inside(w.file, 'documentation')),
      ...call.records.flatMap((folder) => (inside(folder, NOWHERE)
        // The text does not tell where: the record that changed meanwhile.
        ? projects.filter((p) => p.record === p).flatMap((project) => project.folders.filter((f) => hasRecord(f) && recordTouched(call, f)).map((f) => ({ project, folder: f })))
        : locate({ path: folder }))).filter((w) => w.project.record === w.project),
      ...(steps.get(call) || []),
    ];
    // A command that changes files and records them in one go counts as recorded.
    for (const { project, folder, sure } of notes) {
      if (call.failed && !sure && !recordTouched(call, folder)) continue;
      recorded.set(project, { folder, at: call.to });
      for (const p of projects) if (p.record === project) pending.get(p).clear();
    }
  }
}

// Files git ignores (logs, local state) are not work.
for (const [project, files] of pending) {
  const ignored = (names) => {
    if (!names.length) return [];
    const r = spawnSync('git', ['check-ignore', '-z', '--stdin'], { cwd: project.folders[0], env: gitEnv(), input: names.join('\0'), encoding: 'utf8' });
    if (r.status > 1 && names.length > 1) return names.flatMap((n) => ignored([n])); // one in a submodule spoils the whole question
    return r.status === 0 ? r.stdout.split('\0') : [];
  };
  for (const f of ignored([...files].filter((f) => f !== '.'))) files.delete(f);
}

// ---------- (b) uncommitted files newer than the record ----------
function newerThanRecord() {
  // The session's own folder is gone: what lies uncommitted in the main one is not known to be its work.
  if (!hasRecord(place) || cwd !== real(input.cwd || process.cwd())) return { files: [], how: '' };
  let since = recorded.get(own)?.at || 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.md')) since = Math.max(since, fs.statSync(p).mtimeMs); } };
  walk(docs(place));
  const newer = (f) => { try { return path.basename(f) !== '.DS_Store' && fs.statSync(path.join(place, f)).mtimeMs > since; } catch { return false; } };
  const prefix = git(place, 'rev-parse', '--show-prefix')?.trim();
  const status = prefix === undefined ? null : git(place, 'status', '--porcelain', '-z', '--untracked-files=all', '--', '.');
  if (status === null) {
    const files = [];
    const mapFile = path.join(docs(place), 'code-map.md');
    const mapped = fs.existsSync(mapFile) ? parseCodeMap(fs.readFileSync(mapFile, 'utf8')).map((r) => r.Path).filter((p) => p && !isIgnoredPath(p)) : [];
    walkProject(place, docs(place), (file) => files.push(path.relative(place, file)), mapped.length ? mapped : ['.']);
    return { files: files.filter(newer), how: ' (no git: compared file times)' };
  }
  const files = [];
  const entries = status.split('\0');
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i]) continue;
    files.push(entries[i].slice(3).slice(prefix.length));
    if (/^[RC]/.test(entries[i])) i++; // the old name follows
  }
  return { files: files.filter((f) => !f.endsWith('/') && !f.startsWith('documentation/') && newer(f)), how: '' };
}

// ---------- ask ----------
const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const requests = [];
for (const owner of new Set(projects.map((p) => p.record).filter(Boolean))) {
  const { files, how } = owner === own ? newerThanRecord() : { files: [], how: '' };
  const changed = [...new Set([...files, ...projects.filter((p) => p.record === owner).flatMap((p) => [...pending.get(p)].map((f) => (p === owner ? f : `${p.name}:${f}`)))])];
  // A record in another project may be half-written by another session; it concerns this one only after work on it.
  if (owner !== own && !changed.length && !recorded.has(owner)) continue;
  const used = recorded.get(owner)?.folder;
  const root = hasRecord(used) ? used : owner === own && hasRecord(place) ? place : owner.folders.find(hasRecord);
  const dir = docs(root);
  const reasons = [];
  const result = check(dir, 'hook');
  if (result.code === 1) reasons.push(`the record fails its check:\n${result.problems.slice(0, 15).map((p) => '- ' + p).join('\n')}`);
  if (changed.length) {
    const open = openIterations(dir);
    const list = `${changed.length} file(s) changed after the last record update${how} (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', ...' : ''})`;
    reasons.push(open.length
      ? `${list}: record the step in your iteration (in progress: ${open.join(', ')}), or a small fix outside it with tracking.mjs fix "what · result"`
      : `${list}, and no iteration is in progress: for a small fix, tracking.mjs fix "what · result"; for more, open one (tracking.mjs new iteration "<what it delivers>"), write its Goal, then record the step`);
    if (group && group.projects.length > 1) {
      reasons.push(`these projects are linked (${group.projects.map(projectName).join(', ')}): say in that line which of the others this change affects, or that it affects none, and check those it does. In Affects, write a path in a linked project as "- project:path"`);
    }
  }
  if (reasons.length) requests.push(`bring the record in ${dir} up to date (${skill}/SKILL.md):\n${reasons.join('\n')}\nThen run in ${root}: node ${skill}/scripts/tracking.mjs check`);
}
if (requests.length) console.log(JSON.stringify({ decision: 'block', reason: `docdd: before stopping, ${requests.join('\n\nAlso ')}` }));
