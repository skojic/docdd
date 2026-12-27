// docdd: projects that belong together. No dependencies. Node 18+.
// Groups live in ~/.claude/linked-projects.json (or $DOCDD_LINKS), outside every repository:
//   { "groups": [ { "name": "shop", "record": "~/code/shop", "projects": ["~/code/shop*"] } ] }
// `record` is the project whose documentation/ holds the record of the whole group.
// A trailing * matches folder names, ignoring case, so a new sibling joins by itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// native: gives the case on disk, as macOS takes /Code and /code for the same folder
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const expand = (p) => path.resolve(p.replace(/^~(?=\/|$)/, os.homedir()));
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const inside = (p, root) => p === root || p.startsWith(root + path.sep);
// "Shop go-to-market" is cited as shop-go-to-market:path
const clean = (name) => name.toLowerCase().replace(/[^\w.-]+/g, '-');
export const projectName = (root) => clean(path.basename(root));

// Git tells its own hooks which repository they run for; questions about other folders must not inherit that.
// Settings passed the same way (GIT_CONFIG_*) stay.
export const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(?:DIR|WORK_TREE|IMPLICIT_WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|GRAFT_FILE|SHALLOW_FILE|REPLACE_REF_BASE|NO_REPLACE_OBJECTS)$/.test(k)));
export const git = (cwd, ...args) => gitWith('', cwd, ...args);
// The same with text on standard input. null when git fails or finds nothing.
export function gitWith(input, cwd, ...args) {
  try { return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 }); } catch { return null; }
}

// Every working folder of a project: the one in the main checkout first, then those in git worktrees.
// A submodule or a folder without git stands for itself.
export function checkouts(project) {
  const self = real(project);
  const found = git(self, 'rev-parse', '--show-toplevel')?.trim();
  if (!found) return [self];
  const top = real(found);
  const list = (git(self, 'worktree', 'list', '--porcelain') || '').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9))
    // A bare clone and a submodule list their git folder first; that is not a place where work happens.
    .filter((d) => isDir(d) && git(d, 'rev-parse', '--is-inside-work-tree')?.trim() === 'true').map(real);
  if (!list.includes(top)) return [self];
  return list.map((c) => path.join(c, path.relative(top, self))).filter((d) => d === self || isDir(d));
}

// True when a file of the project is on its main branch or on one not yet merged into it, checked out or not.
// A merged branch that was left behind does not count: the file may be deleted since.
export function onBranch(project, file) {
  const is = (ref) => !!ref && git(project, 'rev-parse', '--verify', '--quiet', ref) !== null;
  const remote = git(project, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD')?.trim();
  const main = [remote?.replace('refs/remotes/origin/', 'refs/heads/'), remote, 'refs/heads/main', 'refs/heads/master', 'HEAD'].find(is);
  // No main branch to be found: ask every branch.
  const refs = [...(main ? [main] : []), ...(git(project, 'for-each-ref', '--format=%(refname)', ...(main ? [`--no-merged=${main}`] : []), 'refs/heads', 'refs/remotes') || '').split('\n').filter(Boolean)];
  const out = refs.length ? gitWith(refs.map((r) => `${r}:./${file.replace(/\/$/, '')}\n`).join(''), project, 'cat-file', '--batch-check') : '';
  return / (?:blob|tree) /.test(out || '');
}

const list = (d) => { try { return fs.readdirSync(d); } catch { return null; } };
function members(pattern) {
  const p = expand(pattern);
  if (!p.endsWith('*')) return isDir(p) ? [real(p)] : [];
  const parent = path.dirname(p), start = path.basename(p).slice(0, -1).toLowerCase();
  if (!isDir(parent)) return [];
  return (list(parent) || []).filter((n) => n.toLowerCase().startsWith(start)).map((n) => path.join(parent, n))
    // A linked git worktree (.git is a file) is another checkout of a member, not a project.
    .filter((d) => isDir(d) && !fs.lstatSync(d).isSymbolicLink() && !isFile(path.join(d, '.git')))
    .map(real);
}

// The groups from the file, and what is wrong with it. A bad group is left out, so one mistake does not stop the rest.
export function readLinks() {
  const file = process.env.DOCDD_LINKS || path.join(os.homedir(), '.claude', 'linked-projects.json');
  if (!fs.existsSync(file)) return { groups: [], problem: '' };
  let config;
  try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { groups: [], problem: `${file} cannot be read: ${e.message}` }; }
  if (config && typeof config === 'object' && !Array.isArray(config) && config.groups === undefined) return { groups: [], problem: '' };
  if (!Array.isArray(config?.groups)) return { groups: [], problem: `${file}: "groups" must be a list` };
  const text = (x) => typeof x === 'string' && x !== '';
  const good = (g) => !!g && typeof g === 'object' && (g.projects === undefined || (Array.isArray(g.projects) && g.projects.every(text))) && (g.record === undefined || text(g.record)) && !!(g.projects || g.record);
  const bad = config.groups.flatMap((g, i) => (good(g) ? [] : [i + 1]));
  const groups = config.groups.filter(good);
  const locked = [...new Set(groups.flatMap((g) => g.projects || []).filter((p) => p.endsWith('*')).map((p) => path.dirname(expand(p))).filter((d) => isDir(d) && !list(d)))];
  return { groups, problem: [
    bad.length && `${file}: group ${bad.join(', ')} left out; each needs "projects" (a list of paths) and "record" (a path)`,
    locked.length && `${file}: cannot list ${locked.join(', ')}`,
  ].filter(Boolean).join('; ') };
}

// The names of all projects in any group, without the one that `root` is a checkout of.
export function linkedNames(root) {
  const own = checkouts(root).map(projectName);
  return [...new Set(readLinks().groups.flatMap((g) => [...(g.projects || []), ...(g.record ? [g.record] : [])]).flatMap(members).map(projectName))].filter((n) => !own.includes(n)).sort((a, b) => b.length - a.length);
}

// The projects linked to cwd, or null when it is in no group:
//   projects   the main folder of every member present on this machine, of all groups cwd belongs to
//   here       the member cwd belongs to; place: that member's folder in the checkout cwd is in
//   recordOf   the project that holds the shared record for a member
//   expects    whether a name could be a member, present or not
export function groupOf(cwd) {
  const config = readLinks();
  const at = real(cwd);
  const top = git(at, 'rev-parse', '--show-toplevel')?.trim();
  const rel = top ? path.relative(real(top), at) : '';
  const groups = config.groups.map((g) => {
    const patterns = [...(g.projects || []), ...(g.record ? [g.record] : [])];
    return { name: g.name, patterns, record: g.record ? real(expand(g.record)) : null, projects: [...new Set(patterns.flatMap(members))].sort() };
  });
  // The same folder in the main checkout first: a worktree belongs to its project, also when it lies inside another folder of it.
  for (const spot of [...(top ? checkouts(top).map((c) => path.join(c, rel)) : []), at]) {
    const here = groups.flatMap((g) => g.projects).filter((p) => inside(spot, p)).sort((a, b) => b.length - a.length)[0];
    if (!here) continue;
    const mine = groups.filter((g) => g.projects.includes(here));
    const recordOf = (project) => mine.find((g) => g.record && g.projects.includes(project))?.record || here;
    const expects = (name) => mine.flatMap((g) => g.patterns).some((p) => {
      const last = path.basename(p);
      return last.endsWith('*') ? name.toLowerCase().startsWith(clean(last.slice(0, -1))) : name.toLowerCase() === clean(last);
    });
    return { name: mine.map((g) => g.name).join(', '), record: recordOf(here), recordOf, projects: [...new Set(mine.flatMap((g) => g.projects))].sort(), here, place: path.join(at, path.relative(spot, here)), expects };
  }
  return null;
}
