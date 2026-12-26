// docdd: projects that belong together. No dependencies. Node 18+.
// Groups live in ~/.claude/linked-projects.json (or $DOCDD_LINKS), outside every repository:
//   { "groups": [ { "name": "shop", "record": "~/code/shop", "projects": ["~/code/shop*"] } ] }
// `record` is the project whose documentation/ holds the record of the whole group.
// A trailing * matches folder names, ignoring case, so a new sibling joins by itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const expand = (p) => path.resolve(p.replace(/^~(?=\/|$)/, os.homedir()));
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const inside = (p, root) => p === root || p.startsWith(root + path.sep);
// "Shop go-to-market" is cited as shop-go-to-market:path
export const projectName = (root) => path.basename(root).toLowerCase().replace(/[^\w.-]+/g, '-');

export function git(cwd, ...args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 }); } catch { return null; }
}

// Every working folder of a project: its main one first, then its git worktrees.
// A folder inside a repository, a submodule, or a folder without git stands for itself.
export function checkouts(project) {
  const self = real(project);
  const top = git(self, 'rev-parse', '--show-toplevel')?.trim();
  if (!top || real(top) !== self) return [self];
  const list = (git(self, 'worktree', 'list', '--porcelain') || '').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9))
    // A bare clone and a submodule list their git folder first; that is not a place where work happens.
    .filter((d) => isDir(d) && git(d, 'rev-parse', '--is-inside-work-tree')?.trim() === 'true').map(real);
  return list.includes(self) ? list : [self];
}

function members(pattern) {
  const p = expand(pattern);
  if (!p.endsWith('*')) return isDir(p) ? [real(p)] : [];
  const parent = path.dirname(p), start = path.basename(p).slice(0, -1).toLowerCase();
  if (!isDir(parent)) return [];
  return fs.readdirSync(parent).filter((n) => n.toLowerCase().startsWith(start)).map((n) => path.join(parent, n))
    // A linked git worktree (.git is a file) is another checkout of a member, not a project.
    .filter((d) => isDir(d) && !fs.lstatSync(d).isSymbolicLink() && !isFile(path.join(d, '.git')))
    .map(real);
}

// The group that holds cwd, or null:
//   projects  the main folder of every member present on this machine
//   here      the member cwd belongs to; place: that member's folder in the checkout cwd is in
//   expects   whether a name could be a member, present or not
export function groupOf(cwd) {
  let config;
  try { config = JSON.parse(fs.readFileSync(process.env.DOCDD_LINKS || path.join(os.homedir(), '.claude', 'linked-projects.json'), 'utf8')); } catch { return null; }
  const at = real(cwd);
  const top = git(at, 'rev-parse', '--show-toplevel')?.trim();
  const rel = top ? path.relative(real(top), at) : '';
  // cwd as it is, then the same folder in the project's other checkouts: a worktree belongs to its project.
  const spots = [at, ...(top ? checkouts(top).map((c) => path.join(c, rel)) : [])];
  for (const g of config.groups || []) {
    const patterns = g.projects || [];
    const projects = [...new Set(patterns.flatMap(members))].sort();
    for (const spot of spots) {
      const here = projects.filter((p) => inside(spot, p)).sort((a, b) => b.length - a.length)[0];
      if (!here) continue;
      const up = path.relative(spot, here); // '' or ../..
      const expects = (name) => patterns.some((p) => {
        const n = projectName(p.replace(/\*$/, ''));
        return p.endsWith('*') ? name.toLowerCase().startsWith(n.replace(/-$/, '')) : name.toLowerCase() === n;
      });
      return { name: g.name, record: g.record ? real(expand(g.record)) : here, projects, here, place: path.join(at, up), expects };
    }
  }
  return null;
}
