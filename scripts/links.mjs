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

// Every checkout of a project: its main folder first, then its git worktrees.
export function checkouts(project) {
  const list = (git(project, 'worktree', 'list', '--porcelain') || '').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)).filter(isDir).map(real);
  const top = git(project, 'rev-parse', '--show-toplevel')?.trim();
  // A folder inside a repository, or without git, stands for itself.
  return list.length && top && real(top) === real(project) ? list : [real(project)];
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

// The group that holds cwd: { name, record, projects, here }, or null.
export function groupOf(cwd) {
  let config;
  try { config = JSON.parse(fs.readFileSync(process.env.DOCDD_LINKS || path.join(os.homedir(), '.claude', 'linked-projects.json'), 'utf8')); } catch { return null; }
  // Work in a git worktree belongs to the project the worktree was made from.
  const top = git(cwd, 'rev-parse', '--show-toplevel')?.trim();
  const at = top ? checkouts(top)[0] : real(cwd);
  for (const g of config.groups || []) {
    const projects = [...new Set((g.projects || []).flatMap(members))].sort();
    const here = projects.filter((p) => inside(at, p)).sort((a, b) => b.length - a.length)[0];
    if (here) return { name: g.name, record: g.record ? real(expand(g.record)) : here, projects, here };
  }
  return null;
}
