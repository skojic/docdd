#!/usr/bin/env node
// docdd (documentation-driven development): the deterministic half of the skill.
// The agent writes prose; this script writes ids, timestamps, human decisions,
// the state report's compiled sections, and decides pass/fail.
// No dependencies. Node 18+.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { groupOf, projectName, checkouts, onBranch, git, linkedNames } from './links.mjs';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(SKILL_DIR, 'assets', 'templates');

export const SCHEMA = 2;
export const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/;
// Records made before the rename carry the old name, noni-documentation-tracking; both are valid.
const MARK = /<!--\s*(?:docdd|noni-documentation-tracking) schema:\s*(\d+)\s+since:\s*(\S+)\s*-->/;
const ITERATION_SECTIONS = ['Goal', 'Steps', 'Current state', 'Decisions', 'Risks', 'Challenges', 'Bottlenecks', 'Proposals for improvement', 'Evidence'];
const DECISION_STATUS = ['proposed', 'accepted', 'rejected', 'superseded'];
const RISK_STATUS = ['open', 'mitigated', 'accepted', 'closed'];
const PROPOSAL_STATUS = ['open', 'adopted', 'done', 'rejected'];
const OUTCOMES = ['change', 'keep', 'defer'];
const KINDS = { iteration: ['iterations', 'I'], decision: ['decisions', 'D'], challenge: ['challenges', 'C'] };
// Folders never scanned for code markers or changed files.
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target', 'venv', '__pycache__', 'test-results', 'playwright-report']);
// True when a project path runs through a dependency or build-output folder (dist/, build/, node_modules/ ...).
export const isIgnoredPath = (p) => p.split(/[\\/]/).filter(Boolean).some((seg) => IGNORE_DIRS.has(seg));
const SOURCE_EXT = new Set(['.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.cs', '.swift', '.c', '.h', '.cpp', '.hpp', '.sh', '.ps1', '.vue', '.svelte']);
const TEST_DIR = /^(tests?|__tests__|specs?)$/i;
const MAX_ROWS_PER_TOP = 40;
const MAX_SCAN_FILES = 20000;
const MAX_SCAN_BYTES = 512 * 1024;

// ---------- time ----------
export function now(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}
const day = (ts) => ts.slice(0, 10);
const hhmm = (ts) => ts.slice(11, 13) + ts.slice(14, 16);

// ---------- markdown parsing ----------
export function parseDoc(text) {
  const fm = {};
  let body = text;
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) fm[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    body = text.slice(m[0].length);
  }
  const sections = {};
  let current = null;
  for (const line of body.split('\n')) {
    const h = line.match(/^## (.+?)\s*$/);
    if (h) { current = h[1]; sections[current] = ''; continue; }
    if (current) sections[current] += line + '\n';
  }
  return { fm, sections, body, hasFrontmatter: !!m };
}
const stripComments = (s) => (s || '').replace(/<!--[\s\S]*?-->/g, '').trim();
function setFrontmatter(text, updates) {
  return text.replace(/^---\n([\s\S]*?)\n---/, (_, inner) => {
    const lines = inner.split('\n');
    for (const [k, v] of Object.entries(updates)) {
      const i = lines.findIndex((l) => l.startsWith(k + ':'));
      if (i >= 0) lines[i] = `${k}: ${v}`; else lines.push(`${k}: ${v}`);
    }
    return `---\n${lines.join('\n')}\n---`;
  });
}
function replaceSection(text, name, content) {
  const re = new RegExp(`(^## ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n)([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm');
  if (!re.test(text)) return text.trimEnd() + `\n\n## ${name}\n${content}\n`;
  return text.replace(re, (_, heading) => `${heading}${content}\n\n`); // a function, so that $1 or $& in a quote stays as written
}
const oneLine = (s) => String(s).trim().replace(/\s*[\r\n]+\s*/g, ' '); // a line break would end a heading, a step or a frontmatter value
const blank = (s) => typeof s !== 'string' || !s.trim();
// The words quoted in a section, without the marks; '' when there are none.
const withoutHint = (section) => (section || '').replace(/^\s*<!--[\s\S]*?-->/, '').trim(); // the template's; a step may itself name a comment
const stepLines = (doc) => withoutHint(doc.sections['Steps']).split('\n').filter((l) => l.startsWith('- '));
const quoted = (section) => (section || '').split('\n').filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join('\n').trim();
const quote = (s) => s.split(/\r\n|\r|\n/).map((l) => `> ${l}`).join('\n');
export const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'untitled';

// ---------- record identity (schema marker) ----------
// A folder is a record only if its README carries the marker written by init or upgrade
// (schema 2+), or the v0.1 README text naming the skill (schema 1). Anything else named
// documentation/ is someone else's folder and is left alone.
export function recordInfo(dir) {
  const f = path.join(dir, 'README.md');
  if (!fs.existsSync(f)) return null;
  const t = fs.readFileSync(f, 'utf8');
  const m = t.match(MARK);
  if (m) return { schema: Number(m[1]), since: m[2] };
  if (/noni-documentation-tracking/.test(t)) return { schema: 1, since: null };
  return null;
}
const createdAt = (d) => d.fm.started || d.fm.proposed || d.fm.opened || '';
// Rules added in schema 2 apply only to items created after the record moved to schema 2,
// so upgrading never rewrites or fails history.
const underNewRules = (info, d) => info.schema >= 2 && info.since && Date.parse(createdAt(d)) >= Date.parse(info.since);

// ---------- tables (risks, proposals, code map) ----------
const RISK_COLUMNS = ['ID', 'Risk', 'Likelihood', 'Impact', 'Owner', 'Status', 'Opened', 'Updated', 'Mitigation / note'];
const PROPOSAL_COLUMNS = ['ID', 'Proposal', 'Status', 'From', 'Opened', 'Updated', 'Note'];
const CODEMAP_COLUMNS = ['Path', 'Purpose', 'Decisions', 'Tests', 'Last iteration'];
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const splitRow = (line) => line.replace(/\\\|/g, '\u0000').split('|').slice(1, -1).map((c) => c.replace(/\u0000/g, '|').trim());
// risks.md and proposals.md hold one register each: the first table with exactly these columns. Only that table is
// read and rewritten; every other line of the file stays as it is. Nothing is guessed: what does not fit is named.
const REGISTERS = { R: { file: 'risks.md', columns: RISK_COLUMNS }, P: { file: 'proposals.md', columns: PROPOSAL_COLUMNS } };
const rowId = (line, letter) => (line.match(new RegExp(`^\\|\\s*(${letter}\\d{3,})\\s*\\|`)) || [])[1];
const isRule = (line) => /^\|[\s|:-]+\|\s*$/.test(line);
//   rows      the register's rows; from, to: its lines in the file (from is -1 when there is no register)
//   ids       every id in it, those of broken rows too
//   broken    why it cannot be rewritten without losing something; strays: rows with such an id outside it
export function readRegister(text, letter) {
  const { columns } = REGISTERS[letter];
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith('|') && splitRow(l).join('|') === columns.join('|'));
  let to = from;
  while (from >= 0 && to < lines.length && lines[to].startsWith('|')) to++;
  const rows = [], broken = [], strays = [];
  lines.forEach((line, n) => {
    const id = rowId(line, letter);
    if (/^(?:<{7}|>{7})(?: |$)/.test(line)) broken.push(`line ${n + 1} is a merge conflict mark; keep both rows and remove the marks`);
    if (n < from || n >= to) { if (id) strays.push({ id, line: n + 1 }); return; }
    if (n === from || (n === from + 1 && isRule(line))) return;
    const cells = splitRow(line);
    if (!id) broken.push(`line ${n + 1} has no id (${letter}001)`);
    else if (!/(?<!\\)\|\s*$/.test(line.slice(1))) broken.push(`line ${n + 1} does not end with "|"`);
    else if (cells.length > columns.length) broken.push(`line ${n + 1} has ${cells.length} cells for ${columns.length} columns (write a "|" inside a cell as "\\|")`);
    else rows.push(Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ''])));
  });
  // R2025 in another table is an ordinary word until the register itself has reached R999.
  const ids = lines.slice(Math.max(from, 0), Math.max(to, 0)).map((l) => rowId(l, letter)).filter(Boolean);
  const reached = [...ids, ...strays.map((x) => x.id)].includes(`${letter}999`) || ids.some((id) => id.length > 4);
  const outside = strays.filter((x) => x.id.length === 4 || reached);
  if (from < 0 && outside.length) broken.push(`no table with the columns ${columns.join(', ')}`);
  return { rows, broken, strays: outside, ids, from, to };
}
export const parseRisks = (text) => readRegister(text, 'R').rows;
export const parseProposals = (text) => readRegister(text, 'P').rows;
// What a register holds that was not read, in words; [] when all is well.
const unread = (dir, letter) => {
  const { file } = REGISTERS[letter];
  const { broken, strays } = readRegister(readIf(path.join(dir, file)), letter);
  return [...broken, ...strays.map((x) => `line ${x.line}: ${x.id} lies outside the table and is not read; move the row into the table, or begin it with something else`)].map((what) => ({ file, what }));
};
function openRegister(dir, letter) {
  const file = path.join(dir, REGISTERS[letter].file);
  const register = readRegister(readIf(file), letter);
  if (register.broken.length) throw new Error(`${file} is left as it is, since a change would lose something: ${register.broken.join('; ')}`);
  return { ...register, file };
}
// The one row with this id.
function rowOf({ rows, strays, file }, id) {
  const found = rows.filter((r) => r.ID === id);
  if (found.length > 1) throw new Error(`${id} is used twice in ${file}; first: renumber ${id}`);
  if (!found.length) throw new Error(`${id} not found${strays.some((x) => x.id === id) ? ` in the table of ${file}; line ${strays.find((x) => x.id === id).line} lies outside it` : ''}`);
  return found[0];
}
export function parseCodeMap(text) {
  const rows = [];
  let header = false;
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) { header = false; continue; }
    if (/^\|\s*Path\s*\|/.test(line)) { header = true; continue; }
    if (!header || /^\|[\s|:-]+\|$/.test(line)) continue;
    const cells = splitRow(line);
    const row = {};
    CODEMAP_COLUMNS.forEach((c, i) => (row[c] = cells[i] ?? ''));
    row.Path = row.Path.replace(/`/g, '').trim();
    rows.push(row);
  }
  return rows;
}
function writeRegister(file, letter, rows) {
  const { columns } = REGISTERS[letter];
  const text = fs.readFileSync(file, 'utf8');
  const { from, to } = readRegister(text, letter);
  const table = [`| ${columns.join(' | ')} |`, `|${columns.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${columns.map((c) => cell(r[c])).join(' | ')} |`)];
  const lines = text.split('\n');
  fs.writeFileSync(file, from < 0 ? `${text.trimEnd()}\n\n${table.join('\n')}\n` : [...lines.slice(0, from), ...table, ...lines.slice(to)].join('\n'));
}
const readIf = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

// ---------- project files ----------
// Walks the project (or the given paths) for code markers and changed files.
// Skips hidden folders, dependency and build folders, and the record itself.
export function walkProject(root, dir, onFile, starts = ['.']) {
  let count = 0;
  const recordDir = path.resolve(dir);
  const visit = (p) => {
    if (count >= MAX_SCAN_FILES) return;
    let st;
    try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) {
      if (path.resolve(p) === recordDir) return;
      let entries;
      try { entries = fs.readdirSync(p, { withFileTypes: true }); } catch { return; } // not readable
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory() && IGNORE_DIRS.has(e.name)) continue;
        visit(path.join(p, e.name));
      }
    } else if (st.isFile()) { count++; onFile(p, st); }
  };
  for (const s of starts) visit(path.resolve(root, s));
}
export function findMarkers(root, dir) {
  const found = [];
  walkProject(root, dir, (file, st) => {
    if (st.size > MAX_SCAN_BYTES) return;
    const buf = fs.readFileSync(file);
    if (buf.subarray(0, 1000).includes(0)) return;
    const lines = buf.toString('utf8').split('\n');
    lines.forEach((l, i) => { for (const m of l.matchAll(/\bdecision:\s*(D\d{3,})\b/g)) found.push({ file: path.relative(root, file), line: i + 1, id: m[1] }); });
  });
  return found;
}
// Backticked tokens that look like project paths: contain "/", relative, no globs or URLs.
// A token whose first segment does not exist in the project is not treated as a path.
export function pathRefs(text) {
  const out = [];
  for (const m of stripComments(text).matchAll(/`([^`\s]+)`/g)) {
    let t = m[1];
    if (!t.includes('/') || /[*<>{}|$]/.test(t) || t.includes('://') || t.startsWith('-') || t.startsWith('/') || t.startsWith('~')) continue;
    t = t.replace(/^\.\//, '').replace(/:\d+(-\d+)?(,\d+(-\d+)?)*$/, '').replace(/[.,;)]+$/, '');
    if (t) out.push(t);
  }
  return [...new Set(out)];
}
// Project paths named in a text that do not exist. A first segment that is not there either is no project path.
// `path` (removed) says so itself.
const missingPaths = (root, text) => pathRefs((text || '').replace(/`[^`\n]+`\s*\(removed\)/g, '')).filter((t) => fs.existsSync(path.join(root, t.split('/')[0])) && !fs.existsSync(path.join(root, t)));
function affectsPaths(section) {
  const c = stripComments(section);
  if (/^none:\s*\S/i.test(c)) return { none: true, paths: [] };
  const paths = c.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim())
    .filter((l) => !/\(removed\)\s*$/.test(l)).map((l) => l.replace(/`/g, '').replace(/:\d+(-\d+)?$/, '').split(/\s+/)[0]).filter(Boolean);
  return { none: false, paths };
}

// ---------- loading ----------
// "I012-2026-...md" → I012. Ids have at least three digits: I999 is followed by I1000.
const idOf = (name) => (name.match(/^[A-Z]\d{3,}(?!\d)/) || [''])[0];
const idNumber = (name) => Number(idOf(name).slice(1));
function listKind(dir, kind) {
  const [sub, prefix] = KINDS[kind];
  const d = path.join(dir, sub);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.md') && f.startsWith(prefix)).sort((a, b) => idNumber(a) - idNumber(b) || (a < b ? -1 : 1)).map((f) => {
    const file = path.join(d, f);
    const text = fs.readFileSync(file, 'utf8');
    return { file, name: f, text, ...parseDoc(text) };
  });
}
// The next free id. Looks at every checkout and every branch not merged here, so that two worktrees do not
// take the same one. A branch on another machine that was not fetched is unknown; `renumber` repairs that.
function nextId(dir, letter) {
  const root = path.dirname(path.resolve(dir));
  const record = path.basename(path.resolve(dir));
  const kind = Object.keys(KINDS).find((k) => KINDS[k][1] === letter);
  const table = REGISTERS[letter]?.file;
  const used = [], seen = []; // seen: found by its look only, so a long one counts only after 999
  for (const d of new Set([path.resolve(dir), ...checkouts(root).map((c) => path.join(c, record))])) {
    if (kind) { used.push(...listKind(d, kind).map((x) => idOf(x.name))); continue; }
    const { ids, strays } = readRegister(readIf(path.join(d, table)), letter);
    used.push(...ids); seen.push(...strays.map((x) => x.id));
  }
  const refs = (git(root, 'for-each-ref', '--format=%(refname)', '--no-merged=HEAD', 'refs/heads', 'refs/remotes') || '').split('\n').filter(Boolean);
  if (refs.length) {
    const pattern = kind ? `^id: *${letter}[0-9]{3,}` : `^[|] *${letter}[0-9]{3,} *[|]`;
    const found = git(root, 'grep', '-ohE', '--no-color', pattern, ...refs, '--', `${record}/${kind ? KINDS[kind][0] : table}`) || '';
    seen.push(...found.match(new RegExp(`${letter}\\d{3,}`, 'g')) || []);
  }
  const long = [...used, ...seen].some((id) => id === `${letter}999`) || used.some((id) => id.length > 4);
  used.push(...seen.filter((id) => long || id.length === 4));
  return letter + String(used.reduce((m, id) => Math.max(m, Number(id.slice(1))), 0) + 1).padStart(3, '0');
}
function findById(dir, id) {
  const kind = Object.keys(KINDS).find((k) => KINDS[k][1] === id?.[0]);
  const found = kind ? listKind(dir, kind).filter((d) => idOf(d.name) === id) : [];
  if (found.length > 1) throw new Error(`${id} is used by ${found.map((d) => d.name).join(' and ')}; give one a new id first: renumber <file name>`);
  return found[0];
}
export function parsePoints(section) {
  const points = [];
  let cur = null;
  for (const line of (section || '').replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const h = line.match(/^### (C\d{3,}-\d+)\s*·?\s*(.*)$/);
    if (h) { cur = { id: h[1], claim: h[2].trim(), fields: {}, raw: '' }; points.push(cur); continue; }
    if (!cur) continue;
    cur.raw += line + '\n';
    const f = line.match(/^- (Reasoning|Evidence|Recommendation|Question|Answer|Answered|Outcome):\s*(.*)$/);
    if (f) cur.fields[f[1]] = stripComments(f[2]);
  }
  for (const p of points) {
    const a = p.raw.match(/^- Answer:[^\n]*\n((?:>.*\n?)+)/m);
    if (a) p.fields.Answer = a[1].trim();
  }
  return points;
}

// ---------- commands ----------
function template(name) { return fs.readFileSync(path.join(TEMPLATES, name), 'utf8'); }
const marker = (ts) => `<!-- docdd schema: ${SCHEMA} since: ${ts} -->`;

export function init(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const sub of ['iterations', 'decisions', 'challenges']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const created = [];
  const ts = now();
  for (const [file, tpl] of [['README.md', 'README.md'], ['risks.md', 'risks.md']]) {
    const target = path.join(dir, file);
    if (!fs.existsSync(target)) { fs.writeFileSync(target, template(tpl).replaceAll('{{marker}}', marker(ts)).replaceAll('{{created}}', ts)); created.push(target); }
  }
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) { fs.writeFileSync(ignore, '# written by every check run; local measurement data, kept out of version control\ncheck-log.jsonl\n'); created.push(ignore); }
  return created;
}

// Moves a record to the current schema. Adds the marker; never rewrites existing items.
export function upgrade(dir) {
  const info = recordInfo(dir);
  if (!info) throw new Error(`${dir} is not a docdd record; run init`);
  if (info.schema >= SCHEMA) return `${dir} is already at schema ${info.schema}`;
  const f = path.join(dir, 'README.md');
  const ts = now();
  fs.writeFileSync(f, `${marker(ts)}\n${fs.readFileSync(f, 'utf8')}`);
  return `${dir}: schema ${info.schema} → ${SCHEMA} since ${ts}; items created before then keep the old rules`;
}

export function create(dir, kind, title, { parallel = false } = {}) {
  if (!KINDS[kind]) throw new Error(`unknown kind "${kind}" (iteration, decision, challenge)`);
  if (!title?.trim()) throw new Error('a title is required');
  title = oneLine(title);
  const open = kind === 'iteration' ? listKind(dir, 'iteration').filter((d) => d.fm.status === 'in-progress') : [];
  if (open.length && !parallel) throw new Error(`${open.map((d) => d.fm.id).join(', ')} is still in progress; finish it first, or pass --parallel if it is another session's work running alongside yours`);
  const id = nextId(dir, KINDS[kind][1]);
  const ts = now();
  const [sub] = KINDS[kind];
  const dated = kind === 'decision' ? '' : `-${day(ts)}`;
  const file = path.join(dir, sub, `${id}${dated}-${slugify(title)}.md`);
  let text = template(`${kind}.md`).replaceAll('{{id}}', id).replaceAll('{{ts}}', ts).replaceAll('{{title}}', () => title);
  // A parallel iteration names the ones it runs alongside, so check, status and report can tell them apart.
  if (open.length) text = setFrontmatter(text, { parallel_with: open.map((d) => d.fm.id).join(', ') });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

// Drafts documentation/code-map.md. Top-level files get a row each. A top-level folder that holds source
// files is split: one row per source module, one per folder inside a test folder, one per folder with
// at most one source file; a folder that would give more than MAX_ROWS_PER_TOP rows gets one row per source folder
// instead. With { top: true }, one row per top-level entry (the 0.2 behaviour). Build and dependency
// folders are never listed: the no-git hook would walk them.
export function codemap(dir, { top = false } = {}) {
  const file = path.join(dir, 'code-map.md');
  if (fs.existsSync(file)) throw new Error(`${file} already exists`);
  const root = path.dirname(path.resolve(dir));
  const record = path.resolve(dir);
  const entries = (d) => fs.readdirSync(d, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.') && !(e.isDirectory() && IGNORE_DIRS.has(e.name)) && path.join(d, e.name) !== record)
    .sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const isSource = (name) => SOURCE_EXT.has(path.extname(name).toLowerCase());
  const countSource = (d, depth = 0) => (depth < 6 ? entries(d).reduce((n, e) => n + (e.isDirectory() ? countSource(path.join(d, e.name), depth + 1) : isSource(e.name) ? 1 : 0), 0) : 0);
  const hasSource = (d) => countSource(d) > 0;
  const modules = (d, inTest = false) => {
    const rows = [];
    for (const e of entries(d)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (inTest || countSource(p) <= 1) rows.push(`${rel(p)}/`);
        else rows.push(...modules(p, TEST_DIR.test(e.name)));
      } else if (isSource(e.name)) rows.push(rel(p));
    }
    return rows;
  };
  const sourceDirs = (d) => {
    const own = entries(d).some((e) => e.isFile() && isSource(e.name)) ? [`${rel(d)}/`] : [];
    return own.concat(...entries(d).filter((e) => e.isDirectory() && hasSource(path.join(d, e.name))).map((e) => sourceDirs(path.join(d, e.name))));
  };
  const paths = [];
  for (const e of entries(root)) {
    const p = path.join(root, e.name);
    if (!e.isDirectory()) { paths.push(e.name); continue; }
    if (top || countSource(p) <= 1) { paths.push(`${e.name}/`); continue; }
    let rows = modules(p, TEST_DIR.test(e.name));
    if (rows.length > MAX_ROWS_PER_TOP) rows = sourceDirs(p);
    paths.push(...rows);
  }
  fs.writeFileSync(file, template('code-map.md').replace('{{rows}}', () => paths.map((x) => `| \`${x}\` |  |  |  |  |`).join('\n')));
  return file;
}

export function openIterations(dir) {
  return listKind(dir, 'iteration').filter((d) => d.fm.status === 'in-progress').map((d) => d.fm.id);
}

export function step(dir, id, what) {
  if (blank(what)) throw new Error('describe the step: what was done · result');
  const doc = findById(dir, id);
  if (!doc) throw new Error(`${id} not found`);
  if (doc.fm.status === 'done') throw new Error(`${id} is done; record new work in a new iteration`);
  const current = withoutHint(doc.sections['Steps']);
  const line = `- ${now()} · ${oneLine(what)}`;
  fs.writeFileSync(doc.file, replaceSection(doc.text, 'Steps', current ? `${current}\n${line}` : line));
  return line;
}

// A small fix: one line, no iteration. Each has a file of its own, so that branches never touch the same one.
const FIXES = 'fixes';
export function fix(dir, what) {
  if (blank(what)) throw new Error('describe the fix: what was wrong and changed · result');
  if (!recordInfo(dir)) throw new Error(`${dir} is not a docdd record; run init`);
  const ts = now();
  const line = `- ${ts} · ${oneLine(what)}`;
  // The name holds no word of the text: what is later taken out of the line must not stay in the name.
  const name = `${day(ts)}-${hhmm(ts)}${ts.slice(17, 19)}-${String(Date.now() % 1000).padStart(3, '0')}${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
  fs.mkdirSync(path.join(dir, FIXES), { recursive: true });
  for (let n = 1; ; n++) {
    try { fs.writeFileSync(path.join(dir, FIXES, `${name}${n > 1 ? `-${n}` : ''}.md`), `${line}\n`, { flag: 'wx' }); return line; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}
const fixFiles = (dir) => { try { return fs.readdirSync(path.join(dir, FIXES)).filter((f) => f.endsWith('.md')).sort().map((f) => path.join(dir, FIXES, f)); } catch { return []; } };
// { file, line } of every fix, the oldest first.
const fixes = (dir) => fixFiles(dir).flatMap((file) => readIf(file).split('\n').filter((l) => l.startsWith('- ')).map((line) => ({ file: path.relative(dir, file), line })))
  .map((x) => ({ ...x, at: Date.parse(x.line.slice(2).split(' · ')[0]) || 0 })).sort((a, b) => a.at - b.at || (a.file < b.file ? -1 : 1));
// What a finished iteration still lacks.
const sectionProblems = (doc) => ITERATION_SECTIONS.flatMap((s) => {
  const c = stripComments(doc.sections[s]);
  if (!c) return [`section "${s}" is empty; write it, or "none: <reason>"`];
  return /^none\.?$/i.test(c) ? [`section "${s}" says "none" without a reason`] : [];
});
export function finishIteration(dir, id) {
  const doc = findById(dir, id);
  if (!doc) throw new Error(`${id} not found`);
  if (doc.fm.status === 'done' && ISO.test(doc.fm.finished || '')) throw new Error(`${id} is already done, finished ${doc.fm.finished}`);
  const unwritten = sectionProblems(doc);
  const info = recordInfo(dir);
  if (info && underNewRules(info, doc)) unwritten.push(...missingPaths(path.dirname(path.resolve(dir)), doc.sections['Evidence']).map((t) => `Evidence refers to path ${t}, which does not exist (mark a deleted one: \`${t}\` (removed))`));
  if (unwritten.length) throw new Error(`${id} cannot be finished yet:\n${unwritten.map((p) => '- ' + p).join('\n')}`);
  fs.writeFileSync(doc.file, setFrontmatter(doc.text, { status: 'done', finished: now() }));
  return doc.file;
}

// The agent may decide small things alone (SKILL.md, mode 3). Such a decision carries a reason instead of a quote,
// is listed in the report, and the human can overrule it with `decide` at any time.
const AGENT = 'agent';
export function decideByAgent(dir, id, reason) {
  if (blank(reason)) throw new Error('--reason is required: why this one is small enough, and why this option');
  const doc = findById(dir, id);
  if (!doc) throw new Error(`${id} not found`);
  if (doc.fm.status !== 'proposed' || quoted(doc.sections['Human decision'])) throw new Error(`${id} is ${doc.fm.status === 'proposed' ? 'quoting the human already' : `already ${doc.fm.status}`}; an agent decides only an open one`);
  const ts = now();
  fs.writeFileSync(doc.file, replaceSection(setFrontmatter(doc.text, { status: 'accepted', decided: ts, decided_by: AGENT }), 'Human decision', `Decided by the agent: ${oneLine(reason)}\n\n— agent, ${ts}`));
  return doc.file;
}
const agentReason = (doc) => ((doc.sections['Human decision'] || '').match(/^Decided by the agent:[ \t]*(\S.*)$/m) || [])[1] || '';
// By name and by content: a human's quote is never the agent's, whatever name stands beside it.
const isAgents = (doc) => doc.fm.decided_by === AGENT && !!agentReason(doc) && !quoted(doc.sections['Human decision']);
export function decide(dir, id, status, by, words, { after = false } = {}) {
  if (!['accepted', 'rejected'].includes(status)) throw new Error('status must be accepted or rejected');
  if (blank(by) || blank(words)) throw new Error('--by and --quote are required: the human and their own words');
  by = oneLine(by);
  if (by.toLowerCase() === AGENT) throw new Error('--by names the human; for a small choice of your own: decide <id> --agent --reason "..."');
  const doc = findById(dir, id);
  if (!doc) throw new Error(`${id} not found`);
  // Words once recorded stay. A status set by hand, without them or without a time, is completed here.
  const said = quoted(doc.sections['Human decision']);
  const overruled = isAgents(doc) && doc.fm.status === 'accepted';
  const dated = !overruled && ISO.test(doc.fm.decided || '');
  if (doc.fm.status === 'superseded' || (doc.fm.status !== 'proposed' && !overruled && said && dated && doc.fm.decided_by)) throw new Error(`${id} is already ${doc.fm.status}; its words stay. Write a new decision, then: supersede ${id} <new id>`);
  const other = said && (said !== quoted(quote(words)) || (doc.fm.decided_by && doc.fm.decided_by !== by) || (['accepted', 'rejected'].includes(doc.fm.status) && doc.fm.status !== status));
  if (other && !overruled) throw new Error(`${id} already quotes "${said}" (${doc.fm.status}${doc.fm.decided_by ? `, ${doc.fm.decided_by}` : ''}); pass the same words, name and status to complete it`);
  const ts = dated ? doc.fm.decided : now();
  const fm = { status, decided: ts, decided_by: by };
  if (after) fm.recorded_after = 'true';
  let text = setFrontmatter(doc.text, fm);
  const note = after ? ' · recorded after the decision was made; the quote is the words that show it' : '';
  // What the agent's decision had replaced is in force again.
  if (overruled && status === 'rejected') for (const d of listKind(dir, 'decision').filter((x) => x.fm.status === 'superseded' && x.fm.superseded_by === id)) {
    fs.writeFileSync(d.file, setFrontmatter(d.text, { status: d.fm.status_before || (d.fm.decided ? 'accepted' : 'proposed'), superseded_by: '', status_before: '' }));
  }
  text = replaceSection(text, 'Human decision', `${quote(words)}\n\n— ${by}, ${ts}${note}${overruled ? `\n\nBefore that, on ${doc.fm.decided}, decided by the agent: ${agentReason(doc)}` : ''}`);
  fs.writeFileSync(doc.file, text);
  return doc.file;
}

export function supersede(dir, oldId, newId) {
  const doc = findById(dir, oldId);
  if (!doc) throw new Error(`${oldId} not found`);
  const next = findById(dir, newId);
  if (!next) throw new Error(`${newId} not found`);
  if (oldId === newId) throw new Error('a decision cannot supersede itself');
  const by = doc.fm.status === 'superseded' && findById(dir, doc.fm.superseded_by);
  if (by && by.fm.status !== 'rejected') throw new Error(`${oldId} is already superseded by ${doc.fm.superseded_by}`);
  // The replacement may have been replaced since; what counts is where that ends.
  let last = next;
  for (const passed = new Set(); last.fm.status === 'superseded' && !passed.has(last.fm.id); last = findById(dir, last.fm.superseded_by) || last) {
    if (last.fm.superseded_by === oldId) throw new Error(`${oldId} replaces ${last.fm.id} already; it cannot be replaced by it too`);
    passed.add(last.fm.id);
  }
  if (isAgents(next) && doc.fm.decided_by && !isAgents(doc)) throw new Error(`${oldId} is the human's decision; one made by the agent cannot replace it. Ask, then: decide ${newId} accepted --by ... --quote ...`);
  if (last.fm.status !== 'accepted') throw new Error(`${last.fm.id} is ${last.fm.status}; only an accepted decision can replace another`);
  fs.writeFileSync(doc.file, setFrontmatter(doc.text, { status: 'superseded', superseded_by: newId, status_before: doc.fm.status === 'superseded' ? doc.fm.status_before || 'accepted' : doc.fm.status }));
  return doc.file;
}

export function answer(dir, pointId, outcome, by, words) {
  if (!OUTCOMES.includes(outcome)) throw new Error(`outcome must be one of ${OUTCOMES.join(', ')}`);
  if (blank(by) || blank(words)) throw new Error('--by and --quote are required');
  const doc = findById(dir, pointId.split('-')[0]);
  if (!doc) throw new Error(`${pointId} not found`);
  const lines = doc.text.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`### ${pointId} `) || l === `### ${pointId}`);
  if (start < 0) throw new Error(`${pointId} not found in ${doc.name}`);
  let end = lines.findIndex((l, i) => i > start && /^#{2,3} /.test(l));
  if (end < 0) end = lines.length;
  const kept = lines.slice(start + 1, end).filter((l, i, arr) => {
    if (/^- (Answer|Answered|Outcome):/.test(l)) return false;
    if (/^>/.test(l)) { const prev = arr.slice(0, i).reverse().find((x) => !/^>/.test(x)); return !(prev && prev.startsWith('- Answer:')); }
    return true;
  });
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  const ts = now();
  const block = [...kept, `- Answer: (${oneLine(by)})`, quote(words), `- Answered: ${ts}`, `- Outcome: ${outcome}`, ''];
  lines.splice(start + 1, end - start - 1, ...block);
  let text = lines.join('\n');
  const points = parsePoints(parseDoc(text).sections['Points']);
  if (points.length && points.every((p) => p.fields.Answer && p.fields.Outcome)) text = setFrontmatter(text, { status: 'answered' });
  fs.writeFileSync(doc.file, text);
  return doc.file;
}

export function riskAdd(dir, text, { likelihood = '', impact = '', owner = '', note = '' } = {}) {
  if (blank(text)) throw new Error('describe the risk');
  const file = path.join(dir, 'risks.md');
  const { rows } = openRegister(dir, 'R');
  const id = nextId(dir, 'R');
  const ts = now();
  rows.push({ ID: id, Risk: text, Likelihood: likelihood, Impact: impact, Owner: owner, Status: 'open', Opened: ts, Updated: ts, 'Mitigation / note': note });
  writeRegister(file, 'R', rows);
  return id;
}

export function riskSet(dir, id, status, note) {
  if (!RISK_STATUS.includes(status)) throw new Error(`status must be one of ${RISK_STATUS.join(', ')}`);
  const register = openRegister(dir, 'R');
  const row = rowOf(register, id);
  row.Status = status; row.Updated = now();
  if (note) row['Mitigation / note'] = note;
  writeRegister(register.file, 'R', register.rows);
  return id;
}

export function proposalAdd(dir, text, { from = '', note = '' } = {}) {
  if (blank(text)) throw new Error('describe the proposal');
  const file = path.join(dir, 'proposals.md');
  if (!fs.existsSync(file)) fs.writeFileSync(file, template('proposals.md'));
  const { rows } = openRegister(dir, 'P');
  const id = nextId(dir, 'P');
  const ts = now();
  rows.push({ ID: id, Proposal: text, Status: 'open', From: from, Opened: ts, Updated: ts, Note: note });
  writeRegister(file, 'P', rows);
  return id;
}

export function proposalSet(dir, id, status, note) {
  if (!PROPOSAL_STATUS.includes(status)) throw new Error(`status must be one of ${PROPOSAL_STATUS.join(', ')}`);
  const register = openRegister(dir, 'P');
  const row = rowOf(register, id);
  row.Status = status; row.Updated = now();
  if (note) row.Note = note;
  writeRegister(register.file, 'P', register.rows);
  return id;
}

// Gives one of two items with the same id (made on two branches, then merged) the next free id. `what` is the
// file name for an iteration, decision or challenge; for a risk or proposal the id, and the lower row moves.
// Only the item itself is changed: which of the two a mention elsewhere means is for a reader to tell.
export function renumber(dir, what) {
  if (!what) throw new Error('name the file, or the id of a risk or proposal');
  const name = path.basename(what);
  const old = idOf(name);
  const kind = Object.keys(KINDS).find((k) => KINDS[k][1] === old[0]);
  let id;
  if (kind) {
    const twins = listKind(dir, kind).filter((d) => idOf(d.name) === old);
    if (twins.length < 2) throw new Error(`${old} is not used twice`);
    const doc = twins.find((d) => d.name === name);
    if (!doc) throw new Error(`name one of the files: ${twins.map((d) => d.name).join(', ')}`);
    id = nextId(dir, old[0]);
    const text = setFrontmatter(doc.text, { id })
      .replace(new RegExp(`^# ${old}(?!\\d)`, 'm'), `# ${id}`)
      .replace(new RegExp(`^### ${old}-(?=\\d)`, 'gm'), `### ${id}-`)
      .replace(/<!--[\s\S]*?-->/g, (c) => c.replace(new RegExp(`(?<![\\w:])${old}(?!\\d)`, 'g'), id)); // the template's hints name the item
    const file = path.join(path.dirname(doc.file), id + name.slice(old.length));
    fs.writeFileSync(file, text);
    fs.unlinkSync(doc.file);
  } else if (/^[RP]/.test(old)) {
    const { rows, strays, file } = openRegister(dir, old[0]);
    if (strays.length) throw new Error(`${file}: ${strays.map((x) => `${x.id} in line ${x.line}`).join(', ')} outside the table; move into it what belongs there first`);
    const twins = rows.filter((r) => r.ID === old);
    if (twins.length < 2) throw new Error(`${old} is not used twice`);
    id = nextId(dir, old[0]);
    twins.at(-1).ID = id;
    writeRegister(file, old[0], rows);
  } else throw new Error(`"${what}" is not an iteration, decision, challenge, risk or proposal`);
  // The two items' own names are no mentions: their id line and headings, or their rows in the register.
  const mentions = [];
  const mention = new RegExp(`(?<![\\w:])${old}(?!\\d)`);
  const heading = new RegExp(`^(?:id:|# ${old}(?!\\d)|### ${old}-\\d)`);
  const files = [...Object.keys(KINDS).flatMap((k) => listKind(dir, k).map((d) => d.file)), ...['risks.md', 'proposals.md', 'code-map.md'].map((f) => path.join(dir, f)), ...fixFiles(dir)];
  for (const f of files) {
    const isItem = !!kind && idOf(path.basename(f)) === old || path.basename(f).startsWith(`${id}-`);
    const isRegister = !kind && path.basename(f) === REGISTERS[old[0]].file;
    // The template's hints name the item itself; elsewhere a comment mark is text.
    const text = isItem ? readIf(f).replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, '')) : readIf(f);
    text.split('\n').forEach((l, i) => {
      const own = (isItem && heading.test(l)) || (isRegister && rowId(l, old[0]) === old && !mention.test(l.replace(old, '')));
      if (mention.test(l) && !own) mentions.push(`${path.relative(dir, f)}:${i + 1}`);
    });
  }
  if (kind === 'decision') for (const m of findMarkers(path.dirname(path.resolve(dir)), dir)) if (m.id === old) mentions.push(`${m.file}:${m.line} (code marker)`);
  return { id, old, mentions };
}

// ---------- one writer at a time ----------
// Every writing command reads a file and writes it back; two at once would lose one of the changes or take the
// same id. The lock is shared by all worktrees of a repository. It is a help, never an obstacle: when it cannot be
// had, the command warns and goes on. One older than `stale` was left behind and is removed; waiting takes longer than
// that, so a killed command does not make the next ones write together.
export const LOCK = { wait: 12e3, stale: 10e3 };
export function locked(dir, work, { wait = LOCK.wait, stale = LOCK.stale } = {}) {
  const release = takeLock(dir, wait, stale);
  try { return work(); } finally { release(); }
}
function takeLock(dir, wait, stale) {
  const free = (why) => { console.error(`docdd: writing without a lock (${why}); do not write to this record from two places at once`); return () => {}; };
  const root = path.dirname(path.resolve(dir));
  const common = fs.existsSync(root) && git(root, 'rev-parse', '--git-common-dir')?.trim();
  const place = [common && path.resolve(root, common), path.resolve(dir), root].find((p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } });
  if (!place) return () => {}; // nothing here can be written; the command itself says why
  const lock = path.join(place, common && place === path.resolve(root, common) ? 'docdd.lock' : '.docdd.lock');
  const mine = randomUUID();
  const holder = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const old = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs > stale; } catch { return false; } };
  const make = (f) => { try { fs.writeFileSync(f, mine, { flag: 'wx' }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } };
  const drop = (f) => fs.rmSync(f, { force: true });
  try {
    for (const end = Date.now() + wait; !make(lock);) {
      const left = holder(lock);
      if (left !== null && old(lock)) {
        // Only the one that makes the file named after this very lock may remove it, and only while it is there: same
        // words and still old, since a new lock is empty for a moment.
        const claim = `${lock}.${left.replace(/[^\w-]/g, '').slice(0, 40)}.old`;
        if (make(claim)) { if (holder(lock) === left && old(lock)) drop(lock); drop(claim); } else if (old(claim)) drop(claim);
      }
      if (Date.now() > end) return free(`${lock} is in use`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  } catch (e) { return free(e.message); }
  return () => { try { if (holder(lock) === mine) drop(lock); } catch { /* removed as stale */ } };
}

// ---------- privacy ----------
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,}|re_[A-Za-z0-9]\w{20,}|AIza[\w-]{30,})/;
const PRIVATE = [
  [/(?:\/Users|\/home)\/(?!runner\b|user\b|you\b|me\b)[\w.-]+/, 'a home folder'],
  [/[\w.+-]+@(?!example\.|users\.noreply\.)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/i, 'an e-mail address'],
  [/\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2,3}\b/, 'an address in a private network'],
];
// Where a push from here goes: { remote, repos }. A repo is 'owner/name' on GitHub and '' elsewhere; a folder on this
// machine is left out. A remote may push to several places at once.
function pushTarget(at) {
  const remotes = (git(at, 'remote') || '').split('\n').filter(Boolean);
  const branch = git(at, 'symbolic-ref', '--quiet', 'HEAD')?.trim();
  const push = branch && git(at, 'for-each-ref', '--format=%(push:remotename)', branch)?.trim();
  const remote = [push, git(at, 'config', 'remote.pushDefault')?.trim(), 'origin', remotes[0]].find((x) => x && remotes.includes(x)) || '';
  const urls = remote ? (git(at, 'remote', 'get-url', '--push', '--all', remote) || '').split('\n').filter(Boolean) : [];
  return { remote, repos: [...new Set(urls.flatMap((url) => {
    const [, scheme, host, where] = url.match(/^(\w[\w+.-]*):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/) || url.match(/^()(?:[^@/]+@)?([^/:]{2,}):(.+)$/) || [];
    if (!host || scheme === 'file') return [];
    let real = host;
    // An alias from the ssh settings, as people with two accounts use. This reads settings; it does not connect.
    if (!/^https?$/.test(scheme) && !host.startsWith('-')) try { real = execFileSync('ssh', ['-G', host], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/^hostname (.+)$/m)?.[1] || host; } catch { /* no ssh */ }
    const repo = where.replace(/^\/|\/$|\.git\/?$/g, '');
    return [/^(?:(?:www|ssh)\.)?github\.com$/i.test(real) && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : ''];
  }))] };
}
// 'public', 'private' or 'unknown'. Asked with gh; "public" is remembered for a day, the others for ten minutes.
// Of several places the most open one counts.
function visibility(at, repos) {
  if (process.env.DOCDD_VISIBILITY) return process.env.DOCDD_VISIBILITY;
  const cache = path.join(path.resolve(at, git(at, 'rev-parse', '--git-common-dir')?.trim() || '.git'), 'docdd-visibility.json');
  let known = {};
  try { known = JSON.parse(fs.readFileSync(cache, 'utf8')).repos || {}; } catch { /* not asked yet */ }
  const answers = repos.map((repo) => {
    if (!repo) return 'unknown';
    if (Date.now() - known[repo]?.at < (known[repo]?.answer === 'public' ? 864e5 : 600e3)) return known[repo].answer;
    let answer = 'unknown'; // no gh, no network, not signed in
    try { answer = execFileSync('gh', ['repo', 'view', `github.com/${repo}`, '--json', 'visibility', '-q', '.visibility'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'PUBLIC' ? 'public' : 'private'; } catch { /* unknown */ }
    known[repo] = { answer, at: Date.now() };
    try { fs.writeFileSync(cache, JSON.stringify({ repos: known })); } catch { /* asked again next time */ }
    return answer;
  });
  return ['public', 'unknown'].find((x) => answers.includes(x)) || 'private';
}
// The added lines in git's patch text: { file, line, text, commit }. Counts lines, so that text cannot pass for a header.
function addedLines(patch) {
  const out = [];
  let file = '', commit = '', n = 0, plus = 0, minus = 0;
  for (const l of patch.split('\n')) {
    if (plus > 0 && l.startsWith('+')) { out.push({ file, line: n++, text: l.slice(1), commit }); plus--; continue; }
    if (minus > 0 && l.startsWith('-')) { minus--; continue; }
    const hunk = l.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) { minus = Number(hunk[1] ?? 1); n = Number(hunk[2]); plus = Number(hunk[3] ?? 1); } else if (l.startsWith('+++ ')) file = l.slice(4).replace(/\t$/, '');
    else if (l.startsWith('commit ')) commit = l.slice(7);
  }
  return out;
}
// Lines of the record that the main branch of the remote does not hold: those in its files now, and those that a
// commit still holds although they were changed since. Compared by their text, so no setting for diffs can hide one.
function newLines(at, remote) {
  const main = remote && ['HEAD', 'main', 'master'].map((x) => `refs/remotes/${remote}/${x}`).find((x) => git(at, 'rev-parse', '--verify', '--quiet', x));
  const published = new Set(main ? (git(at, 'grep', '-ha', '--no-color', '--no-line-number', '--no-column', '-e', '', main, '--', '.') || '').split('\n') : []);
  const now = [];
  const skipped = [];
  for (const file of new Set((git(at, 'ls-files', '-z', '-c', '-o', '--exclude-standard', '--', '.') || '').split('\0').filter(Boolean))) {
    let data;
    try { const f = path.join(at, file); if (!fs.lstatSync(f).isFile()) continue; if (fs.statSync(f).size > 5e6) { skipped.push(file); continue; } data = fs.readFileSync(f); } catch { continue; } // deleted
    if (!data.subarray(0, 8000).includes(0)) data.toString('utf8').split('\n').forEach((text, i) => { if (!published.has(text)) now.push({ file, line: i + 1, text, commit: '' }); });
  }
  const here = new Set(now.map((l) => l.text));
  const past = git(at, 'rev-parse', '--verify', '--quiet', 'HEAD') ? git(at, '-c', 'core.quotePath=false', 'log', '-m', '-p', '--text', '--no-show-signature', '--format=commit %h', '--no-color', '--no-ext-diff', '--no-textconv', '--no-prefix', '--relative', '--unified=0', main ? `${main}..HEAD` : 'HEAD', '--', '.') : '';
  if (past === null) skipped.push('the commits not pushed yet');
  const old = new Map(); // a merge shows a line once for each side
  for (const l of addedLines(past || '')) if (!published.has(l.text) && !here.has(l.text)) old.set(`${l.file}\n${l.text}`, l);
  return { lines: [...now, ...old.values()], skipped };
}
// Warnings, not failures: a pattern cannot know what is private, and may be wrong.
export function privacy(dir) {
  const at = path.resolve(dir); // the record may be a repository of its own
  const root = path.dirname(at);
  if (git(at, 'rev-parse', '--git-dir') === null) return [];
  const { remote, repos } = pushTarget(at);
  const { lines, skipped } = newLines(at, remote);
  const warn = (l, what) => `${path.basename(at)}/${l.file}:${l.line} ${l.commit ? `in commit ${l.commit}, changed since, ` : ''}holds ${what}`;
  const advice = (l) => (l.commit ? 'rewrite that commit before it is pushed, or the push publishes it' : 'take it out');
  const out = lines.filter((l) => SECRET.test(l.text)).map((l) => `${warn(l, 'what looks like a password or key')}; ${advice(l)}, and replace the key if it was pushed`);
  if (skipped.length) out.push(`too large to search for private details: ${skipped.join(', ')}`);
  const names = linkedNames(root).map((name) => [name, new RegExp(`(?<![\\w-])${name.replace(/[.]/g, '\\.').replace(/-+/g, '[^\\w.]+')}(?![\\w-])`, 'i')]);
  const found = lines.flatMap((l) => {
    const what = PRIVATE.filter(([p]) => p.test(l.text)).map(([, x]) => x);
    const name = names.find(([, p]) => p.test(l.text))?.[0];
    if (name) what.push(`the name of another project, ${name}`);
    return what.length ? [[l, what.join(' and ')]] : [];
  });
  const seen = found.length ? visibility(at, repos) : 'private'; // asked only when it matters
  if (seen === 'private') return out;
  const why = seen === 'public' ? 'this repository is public' : 'whether this repository is public could not be found out';
  return [...out, ...found.map(([l, what]) => `${warn(l, what)}; ${why}${l.commit ? `; ${advice(l)}` : ''}`)];
}

// ---------- check ----------
export function check(dir, source = 'cli') {
  const problems = [], notes = [];
  const add = (where, what) => problems.push(`${where}: ${what}`);
  if (!fs.existsSync(dir)) return { code: 2, problems: [`${dir} does not exist; run init first`] };
  const info = recordInfo(dir);
  if (!info) return { code: 2, problems: [`${dir} is not a docdd record (its README.md carries no marker); run init, or upgrade for a v0.1 record`] };
  const root = path.dirname(path.resolve(dir));
  const exists = (rel) => fs.existsSync(path.join(root, rel));
  // "project:path" in Affects points into a linked project (scripts/links.mjs). Checked when that project is here.
  const group = groupOf(root);
  const affectsProblem = (p) => {
    const m = p.match(/^([\w.-]+):(.+)$/);
    if (exists(p)) return '';
    // Without a group (CI, another machine) a project cannot be checked, and the check says so. A URL, or a
    // file's name before the colon, is a mistake.
    if (!m || m[2].startsWith('//') || (!group && (exists(m[1]) || /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|vue|svelte|md|txt|json|html|css|scss|xml|csv|sh|sql|toml|ya?ml|tf|ini|cfg|lock)$/i.test(m[1])))) return 'does not exist (mark a deleted path "(removed)")';
    if (!group) { notes.push(`not checked, no linked projects here: ${p}`); return ''; }
    const targets = group.projects.filter((x) => projectName(x) === m[1].toLowerCase()); // two may share a folder name
    // A member that is not on this machine cannot be checked; a name that fits no member is a mistake.
    if (!targets.length) return group.expects(m[1]) ? '' : `names a project that is not linked (linked: ${group.projects.map(projectName).join(', ')})`;
    // The file may still be on a branch, in a worktree or not checked out at all.
    return targets.some((t) => checkouts(t).some((c) => fs.existsSync(path.join(c, m[2]))) || onBranch(t, m[2])) ? '' : `does not exist in ${targets.join(' or ')} (mark a deleted path "(removed)")`;
  };
  const pathCheck = (where, text) => {
    for (const t of missingPaths(root, text)) add(where, `refers to path ${t}, which does not exist`);
  };
  const ids = new Set();
  const all = {};
  for (const kind of Object.keys(KINDS)) {
    all[kind] = listKind(dir, kind);
    for (const d of all[kind]) {
      const where = `${KINDS[kind][0]}/${d.name}`;
      if (!d.hasFrontmatter) { add(where, 'no frontmatter'); continue; }
      if (!d.fm.id || idOf(d.name) !== d.fm.id) add(where, `id "${d.fm.id || ''}" does not match the file name`);
      if (ids.has(d.fm.id)) add(where, `duplicate id ${d.fm.id}`);
      ids.add(d.fm.id);
      for (const k of ['started', 'finished', 'proposed', 'decided', 'opened']) {
        if (d.fm[k] && !ISO.test(d.fm[k])) add(where, `${k} "${d.fm[k]}" is not an ISO timestamp with offset (use: tracking.mjs now)`);
      }
    }
  }
  const register = (letter) => {
    for (const { file, what } of unread(dir, letter)) add(file, what);
    return readRegister(readIf(path.join(dir, REGISTERS[letter].file)), letter).rows;
  };
  let risks = [];
  const riskFile = path.join(dir, 'risks.md');
  if (!fs.existsSync(riskFile)) add('risks.md', 'missing');
  else {
    risks = register('R');
    const seen = new Set();
    for (const r of risks) {
      const where = `risks.md ${r.ID}`;
      if (seen.has(r.ID)) add(where, 'duplicate id');
      seen.add(r.ID); ids.add(r.ID);
      if (!r.Risk) add(where, 'no description');
      if (!RISK_STATUS.includes(r.Status)) add(where, `status "${r.Status}" is not one of ${RISK_STATUS.join(', ')}`);
      if (r.Status === 'open' && !r.Owner) add(where, 'open risk without an owner');
      for (const k of ['Opened', 'Updated']) if (!ISO.test(r[k])) add(where, `${k} "${r[k]}" is not an ISO timestamp`);
    }
  }
  const proposals = register('P');
  for (const p of proposals) {
    const where = `proposals.md ${p.ID}`;
    if (ids.has(p.ID)) add(where, 'duplicate id');
    ids.add(p.ID);
    if (!p.Proposal) add(where, 'no description');
    if (!PROPOSAL_STATUS.includes(p.Status)) add(where, `status "${p.Status}" is not one of ${PROPOSAL_STATUS.join(', ')}`);
    for (const k of ['Opened', 'Updated']) if (!ISO.test(p[k])) add(where, `${k} "${p[k]}" is not an ISO timestamp`);
  }
  // R2025 or P4000 is an ordinary word until the record itself has ids that long.
  const past999 = new Set([...ids].filter((id) => id?.length > 4 || /999$/.test(id || '')).map((id) => id[0]));
  // Ids written as "project:D003" cite another project's record and are not resolved here.
  const refCheck = (where, text) => {
    for (const m of new Set([...stripComments(text).matchAll(/(?:^|[^\w:])([DRCIP]\d{3,})\b/gm)].map((x) => x[1]))) if (!ids.has(m) && (m.length === 4 || past999.has(m[0]))) add(where, `refers to ${m}, which does not exist`);
  };
  for (const p of proposals) refCheck(`proposals.md ${p.ID}`, `${p.From} ${p.Note}`);
  const inProgress = all.iteration.filter((d) => d.fm.status === 'in-progress');
  const stampCheck = (where, kind, lines) => {
    for (const l of lines) {
      const ts = l.slice(2).split(' · ')[0].trim();
      if (ts === 'reconstructed') continue;
      if (!ISO.test(ts)) add(where, `${kind} "${l.slice(0, 60)}" has no full timestamp (use: tracking.mjs ${kind})`);
      else if (Date.parse(ts) > Date.now() + 60e3) add(where, `${kind} "${l.slice(0, 60)}" is timestamped in the future`);
    }
  };
  for (const { file, line } of fixes(dir)) { stampCheck(file, 'fix', [line]); refCheck(file, line); }
  const undeclared = inProgress.filter((d) => !d.fm.parallel_with);
  if (undeclared.length > 1) add('iterations', `${undeclared.length} iterations in progress without a parallel_with line (${undeclared.map((d) => d.fm.id).join(', ')}); finish one, or open the second with --parallel`);
  for (const d of all.iteration.filter((x) => x.fm.parallel_with)) {
    for (const ref of d.fm.parallel_with.split(/[\s,]+/).filter(Boolean)) {
      if (!all.iteration.some((x) => x.fm.id === ref)) add(`iterations/${d.name}`, `parallel_with names ${ref}, which is not an iteration`);
    }
  }
  for (const d of all.iteration) {
    const where = `iterations/${d.name}`;
    if (!['in-progress', 'done'].includes(d.fm.status)) add(where, `status "${d.fm.status}" is not in-progress or done`);
    if (!d.fm.started) add(where, 'no started timestamp');
    if (d.fm.status === 'done') {
      if (!d.fm.finished) add(where, 'done without a finished timestamp (use: tracking.mjs finish)');
      for (const p of sectionProblems(d)) add(where, p);
    }
    stampCheck(where, 'step', stepLines(d));
    refCheck(where, d.body);
    // Steps say what was done then, and finished work is history: code moves on. `finish` looked at the evidence once.
    if (d.fm.status === 'in-progress' && underNewRules(info, d)) pathCheck(where, d.sections['Evidence']);
  }
  for (const d of all.decision) {
    const where = `decisions/${d.name}`;
    if (!DECISION_STATUS.includes(d.fm.status)) add(where, `status "${d.fm.status}" is not one of ${DECISION_STATUS.join(', ')}`);
    if (!d.fm.proposed) add(where, 'no proposed timestamp');
    if (!stripComments(d.sections['Question'])) add(where, 'no question');
    const options = Object.keys(d.sections).filter((s) => s.startsWith('Option'));
    if (options.length < 2) add(where, `${options.length} option(s); a decision needs at least two`);
    for (const o of options) if (!stripComments(d.sections[o])) add(where, `"${o}" is empty`);
    const decided = ['accepted', 'rejected'].includes(d.fm.status);
    if (decided) {
      if (!ISO.test(d.fm.decided || '')) add(where, `${d.fm.status} without a decided timestamp (use: tracking.mjs decide)`);
      if (!d.fm.decided_by) add(where, `${d.fm.status} without decided_by`);
      if (d.fm.decided_by === AGENT && !quoted(d.sections['Human decision'])) { if (!agentReason(d)) add(where, 'decided by the agent without a reason; write it after "Decided by the agent:"'); }
      else if (!/^>[ \t]*\S/m.test(d.sections['Human decision'] || '')) add(where, `${d.fm.status} without the human's words quoted under "Human decision"`);
    }
    if (d.fm.status === 'superseded' && !ids.has(d.fm.superseded_by)) add(where, `superseded_by "${d.fm.superseded_by || ''}" does not exist`);
    refCheck(where, d.body);
    if (underNewRules(info, d)) {
      if (d.fm.status === 'accepted') {
        const a = affectsPaths(d.sections['Affects']);
        if (!a.none && !a.paths.length) add(where, 'accepted without "Affects": list the paths it changes as "- path", or "none: <reason>"');
      }
      if (['proposed', 'accepted'].includes(d.fm.status)) pathCheck(where, `${d.sections['Recommendation'] || ''}\n${d.sections['Consequences'] || ''}`);
    }
    if (['proposed', 'accepted'].includes(d.fm.status) && d.sections['Affects'] !== undefined) for (const p of affectsPaths(d.sections['Affects']).paths) {
      const problem = affectsProblem(p);
      if (problem) add(where, `Affects ${p}, which ${problem}`);
    }
  }
  for (const d of all.challenge) {
    const where = `challenges/${d.name}`;
    if (!['open', 'answered'].includes(d.fm.status)) add(where, `status "${d.fm.status}" is not open or answered`);
    const points = parsePoints(d.sections['Points']);
    if (!points.length) add(where, 'no points (### C00N-1 · claim)');
    const strict = underNewRules(info, d);
    for (const p of points) {
      for (const f of ['Reasoning', 'Evidence', 'Question']) if (!p.fields[f]) add(`${where} ${p.id}`, `no ${f}`);
      if (p.fields.Answer !== undefined || p.fields.Outcome) {
        if (!/^>[ \t]*\S/m.test(p.fields.Answer || '')) add(`${where} ${p.id}`, 'answer is not the human\'s words in a > quote');
        if (!ISO.test(p.fields.Answered || '')) add(`${where} ${p.id}`, 'no Answered timestamp');
        if (!OUTCOMES.includes(p.fields.Outcome)) add(`${where} ${p.id}`, `outcome "${p.fields.Outcome || ''}" is not one of ${OUTCOMES.join(', ')}`);
        if (strict && !p.fields.Recommendation) add(`${where} ${p.id}`, 'answered without a Recommendation line, so the answer cannot be mapped to an outcome');
      } else if (d.fm.status === 'answered') add(`${where} ${p.id}`, 'challenge marked answered but this point has no answer');
      if (strict && d.fm.status === 'open') pathCheck(`${where} ${p.id}`, p.fields.Evidence || '');
    }
    refCheck(where, d.body);
  }
  const codeMapFile = path.join(dir, 'code-map.md');
  if (fs.existsSync(codeMapFile)) {
    const text = fs.readFileSync(codeMapFile, 'utf8');
    for (const r of parseCodeMap(text)) {
      const where = `code-map.md ${r.Path}`;
      if (!r.Path) continue;
      if (!exists(r.Path)) add(where, 'path does not exist');
      if (isIgnoredPath(r.Path)) add(where, 'is a build or dependency folder; drop the row (without git the hook would walk it)');
      if (!r.Purpose) add(where, 'no purpose');
      refCheck(where, `${r.Decisions} ${r['Last iteration']}`);
    }
  }
  for (const m of findMarkers(root, dir)) if (!ids.has(m.id) && (m.id.length === 4 || past999.has('D'))) add(`${m.file}:${m.line}`, `code marker "decision: ${m.id}" names a decision that does not exist`);
  for (const f of fs.readdirSync(dir).filter((f) => /^state-report-.*\.md$/.test(f))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    if (unwrittenReport(text)) add(f, 'has unfilled <!-- fill --> sections');
  }
  const result = { code: problems.length ? 1 : 0, problems, notes };
  try { fs.appendFileSync(path.join(dir, 'check-log.jsonl'), JSON.stringify({ at: now(), source, pass: !problems.length, problems }) + '\n'); } catch {}
  return result;
}

// ---------- health (shared by metrics and report) ----------
function health(dir) {
  const its = listKind(dir, 'iteration');
  const decs = listKind(dir, 'decision');
  let live = 0, reconstructed = 0, shared = 0;
  for (const d of its) {
    const lines = stepLines(d);
    const stamps = lines.filter((l) => /^- \d{4}-/.test(l)).map((l) => l.slice(2).split(' · ')[0].trim());
    live += stamps.length;
    reconstructed += lines.filter((l) => l.startsWith('- reconstructed · ')).length;
    const seen = {};
    for (const s of stamps) seen[s] = (seen[s] || 0) + 1;
    shared += Object.values(seen).filter((n) => n > 1).reduce((a, n) => a + n, 0);
  }
  const total = live + reconstructed;
  const after = decs.filter((d) => d.fm.recorded_after === 'true').map((d) => d.fm.id);
  const fast = decs.filter((d) => d.fm.recorded_after !== 'true' && !isAgents(d) && d.fm.proposed && d.fm.decided && Date.parse(d.fm.decided) - Date.parse(d.fm.proposed) < 60e3).map((d) => d.fm.id);
  return { live, reconstructed, share: total ? Math.round((reconstructed / total) * 100) / 100 : null, shared, after, fast };
}

// ---------- report ----------
const parallelOf = (d) => (d.fm.parallel_with ? ` (parallel with ${d.fm.parallel_with})` : '');
// Iterations whose time span overlaps the source iteration's span: work that ran alongside it.
function overlapping(its, src) {
  if (!src) return [];
  const end = (d) => Date.parse(d.fm.finished || '') || Date.now();
  return its.filter((d) => d !== src && Date.parse(d.fm.started) < end(src) && end(d) > Date.parse(src.fm.started));
}

const BY_AGENT = 'Decided by the agent';
// Text copied into a report must not pass for one of its own marks.
const inReport = (l) => l.replace(/<!--/g, '&lt;!--');
const unwrittenReport = (text) => /^\s*<!--\s*fill/m.test(text);
const RECENT = 10; // of decisions, iterations and fixes; the folders hold the rest
const older = (n, where) => (n > 0 ? [`\n${n} older not listed: \`${where}\`.`] : []);
const reportFiles = (dir) => fs.readdirSync(dir).filter((f) => /^state-report-.*\.md$/.test(f)).sort();
export function report(dir, { from = '' } = {}) {
  const ts = now();
  const its = listKind(dir, 'iteration');
  const decs = listKind(dir, 'decision');
  const chs = listKind(dir, 'challenge');
  const risks = parseRisks(readIf(path.join(dir, 'risks.md')));
  const proposals = parseProposals(readIf(path.join(dir, 'proposals.md'))).filter((p) => p.Status === 'open');
  const latest = its[its.length - 1];
  let src;
  if (from) {
    src = its.find((d) => d.fm.id === from);
    if (!src) throw new Error(`${from} is not an iteration`);
  } else src = [...its].reverse().find((d) => d.fm.status === 'done') || latest;
  const others = its.filter((d) => d.fm.status === 'in-progress' && d !== src);
  const alongside = overlapping(its, src).filter((d) => !others.includes(d));
  const sec = (d, s) => (d ? stripComments(d.sections[s]) || '_empty_' : '_no iteration yet_');
  const awaiting = decs.filter((d) => d.fm.status === 'proposed');
  const openRisks = risks.filter((r) => r.Status === 'open');
  const unanswered = chs.flatMap((d) => parsePoints(d.sections['Points']).filter((p) => !p.fields.Outcome).map((p) => ({ ...p, file: d.name })));
  const h = health(dir);
  // A report of the same minute is replaced only while it is unwritten.
  let file = path.join(dir, `state-report-${day(ts)}-${hhmm(ts)}.md`);
  if (fs.existsSync(file) && !unwrittenReport(readIf(file))) file = file.replace(/\.md$/, `${ts.slice(17, 19)}.md`);
  // What the agent decided is shown until a written report has shown it. Known by title and time: an id may be
  // given to another decision by `renumber`, and a merge brings decisions older than the last report.
  const shown = reportFiles(dir).map((f) => readIf(path.join(dir, f))).filter((t) => !unwrittenReport(t))
    .flatMap((t) => Object.entries(parseDoc(t).sections).filter(([name]) => name.startsWith(BY_AGENT)).map(([, text]) => text)).join('\n');
  const mark = (d) => inReport(` · ${d.fm.title} · ${d.fm.decided}: `);
  const byAgent = decs.filter((d) => isAgents(d) && d.fm.status === 'accepted' && !shown.includes(mark(d)));
  const decided = decs.filter((d) => d.fm.status !== 'proposed').sort((a, b) => (Date.parse(a.fm.decided) || 0) - (Date.parse(b.fm.decided) || 0));
  const small = fixes(dir).map((x) => x.line);
  const notRead = (letter) => unread(dir, letter).map(({ file, what }) => `\n- Not read, so not listed here: ${file}, ${what}`).join('');
  const out = [
    '---',
    `generated: ${ts}`,
    `source_iteration: ${src ? src.fm.id : 'none'}`,
    `latest_iteration: ${latest ? latest.fm.id : 'none'}`,
    `in_progress: ${its.filter((d) => d.fm.status === 'in-progress').map((d) => d.fm.id).join(', ') || 'none'}`,
    `decisions: ${decs.length} (${awaiting.length} awaiting a human)`,
    `open_risks: ${openRisks.length}`,
    `open_proposals: ${proposals.length}`,
    `unanswered_challenges: ${unanswered.length}`,
    '---',
    `# State report · ${day(ts)} ${ts.slice(11, 16)}`,
    '',
    '## Summary',
    `<!-- fill: 3–6 sentences. Where the build stands, what changed since the last report, what needs the human. Only facts that appear in the sections below. The compiled sections come from ${src ? src.fm.id : 'no iteration'}; describe other iterations only as what they are (for example another session's work). -->`,
    '',
    `## Current state (from ${src ? src.fm.id : '—'})`,
    sec(src, 'Current state'),
    '',
    '## Other iterations in progress',
    others.length ? others.map((d) => `- ${d.fm.id} · ${d.fm.title}${parallelOf(d)}, started ${d.fm.started}\n  - Goal: ${stripComments(d.sections['Goal']) || 'not written yet'}`).join('\n') : 'None.',
    '',
    `## Ran alongside ${src ? src.fm.id : '—'}`,
    alongside.length ? alongside.map((d) => `- ${d.fm.id} · ${d.fm.title} · ${d.fm.status}${parallelOf(d)}`).join('\n') : 'Nothing: no other iteration overlapped it in time.',
    '',
    '## Awaiting a human decision',
    awaiting.length ? awaiting.map((d) => `- ${d.fm.id} · ${d.fm.title} (proposed ${d.fm.proposed})`).join('\n') : 'Nothing.',
    '',
    `## ${BY_AGENT}, not shown in an earlier report`,
    byAgent.length ? byAgent.map((d) => `- ${d.fm.id}${mark(d)}${agentReason(d)}`).join('\n') : 'Nothing.',
    '',
    '## Unanswered challenge points',
    unanswered.length ? unanswered.map((p) => `- ${p.id} · ${p.claim}\n  - Question: ${p.fields.Question || '—'}`).join('\n') : 'Nothing.',
    '',
    '## Recent decisions',
    decided.length ? ['| ID | Decision | Status | Decided | By |', '|---|---|---|---|---|', ...decided.slice(-RECENT).map((d) => `| ${d.fm.id} | ${cell(d.fm.title)} | ${d.fm.status}${d.fm.superseded_by ? ' by ' + d.fm.superseded_by : ''}${d.fm.recorded_after === 'true' ? ' (recorded after)' : ''} | ${day(d.fm.decided || '—')} | ${cell(d.fm.decided_by || '—')} |`)].join('\n') : 'None recorded.',
    ...older(decided.length - RECENT, 'decisions/'),
    '',
    '## Open risks',
    openRisks.length ? ['| ID | Risk | Likelihood | Impact | Owner |', '|---|---|---|---|---|', ...openRisks.map((r) => `| ${r.ID} | ${cell(r.Risk)} | ${cell(r.Likelihood)} | ${cell(r.Impact)} | ${cell(r.Owner)} |`)].join('\n') : 'None open.',
    ...(notRead('R') ? [notRead('R')] : []),
    '',
    '## Open proposals',
    proposals.length ? ['| ID | Proposal | From | Opened |', '|---|---|---|---|', ...proposals.map((p) => `| ${p.ID} | ${cell(p.Proposal)} | ${cell(p.From || '—')} | ${day(p.Opened)} |`)].join('\n') : 'None open.',
    ...(notRead('P') ? [notRead('P')] : []),
    '',
    `## Bottlenecks (from ${src ? src.fm.id : '—'})`,
    sec(src, 'Bottlenecks'),
    '',
    `## Proposals for improvement (from ${src ? src.fm.id : '—'})`,
    sec(src, 'Proposals for improvement'),
    '',
    '## Record health',
    `- Steps: ${h.live} recorded live, ${h.reconstructed} reconstructed${h.share === null ? '' : ` (${Math.round(h.share * 100)}% reconstructed)`}; ${h.shared} live steps share a timestamp with another step.`,
    `- Of ${decs.length} decisions, ${h.after.length} were recorded after they were made, and ${h.fast.length} decided less than a minute after they were proposed without saying so${h.fast.length ? ` (latest: ${h.fast.slice(-3).join(', ')})` : ''}.`,
    '',
    '## Recent iterations',
    its.length ? its.slice(-RECENT).map((d) => `- ${d.fm.id} · ${d.fm.title} · ${d.fm.status}${parallelOf(d)} · ${day(d.fm.started || '—')}${d.fm.finished ? ' → ' + day(d.fm.finished) : ''}`).join('\n') : 'None.',
    ...older(its.length - RECENT, 'iterations/'),
    '',
    '## Recent small fixes',
    small.length ? small.slice(-RECENT).join('\n') : 'None.',
    ...older(small.length - RECENT, `${FIXES}/`),
    '',
    '## Next steps',
    '<!-- fill: the next 1–5 steps, each tied to an iteration, decision, risk, proposal or challenge id above. -->',
    '',
  ].map((l) => (l.startsWith('<!-- fill') ? l : inReport(l))).join('\n');
  fs.writeFileSync(file, out);
  return file;
}

// ---------- status & metrics ----------
function newestRecordChange(dir) {
  let t = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md') && !/^state-report-/.test(e.name) && !(d === dir && e.name === 'README.md')) t = Math.max(t, fs.statSync(p).mtimeMs);
    }
  };
  walk(dir);
  return t;
}
const brief = (s) => (s.length > 70 ? `${s.slice(0, 70).trimEnd()}…` : s);
export function status(dir) {
  const info = fs.existsSync(dir) ? recordInfo(dir) : null;
  if (!info) return `${dir} is not a docdd record; run init`;
  const its = listKind(dir, 'iteration');
  const reports = reportFiles(dir);
  const lines = [];
  lines.push(`schema: ${info.schema}${info.schema < SCHEMA ? ` (run upgrade to move to ${SCHEMA})` : ''}`);
  let latest = `latest report: ${reports.at(-1) || 'none'}`;
  if (reports.length && newestRecordChange(dir) > fs.statSync(path.join(dir, reports.at(-1))).mtimeMs) latest += ' (older than the latest record change; what follows is current)';
  lines.push(latest);
  const ip = its.filter((d) => d.fm.status === 'in-progress');
  lines.push(`in progress: ${ip.length ? ip.map((d) => `${d.fm.id} ${d.fm.title}${parallelOf(d)}`).join('; ') : 'none'}`);
  if (ip.length > 1) lines.push('  more than one iteration is open: record only into the one you opened; report with --from <yours>');
  const last = its.filter((d) => d.fm.status === 'done').sort((a, b) => (Date.parse(a.fm.finished) || 0) - (Date.parse(b.fm.finished) || 0)).at(-1);
  if (last) {
    const state = oneLine(stripComments(last.sections['Current state']));
    lines.push(`last finished: ${last.fm.id} ${last.fm.title} (${day(last.fm.finished || '—')})`, `  current state then: ${state.length > 600 ? `${state.slice(0, 600)}… (more in iterations/${last.name})` : state || 'not written'}`);
  }
  const recent = listKind(dir, 'decision').filter((d) => d.fm.status === 'accepted').sort((a, b) => (Date.parse(a.fm.decided) || 0) - (Date.parse(b.fm.decided) || 0)).slice(-5);
  if (recent.length) lines.push(`latest decisions: ${recent.map((d) => `${d.fm.id} ${d.fm.title}${isAgents(d) ? ' (by the agent)' : ''}`).join('; ')}`);
  const small = fixes(dir);
  if (small.length) lines.push(`small fixes: ${small.length}, the latest: ${small.at(-1).line.slice(2)}`);
  const awaiting = listKind(dir, 'decision').filter((d) => d.fm.status === 'proposed');
  lines.push(`awaiting a human decision: ${awaiting.length ? awaiting.map((d) => `${d.fm.id} ${d.fm.title}`).join('; ') : 'none'}`);
  const unanswered = listKind(dir, 'challenge').flatMap((d) => parsePoints(d.sections['Points']).filter((p) => !p.fields.Outcome).map((p) => p.id));
  lines.push(`unanswered challenge points: ${unanswered.length ? unanswered.join(', ') : 'none'}`);
  const open = parseRisks(readIf(path.join(dir, 'risks.md'))).filter((r) => r.Status === 'open');
  lines.push(`open risks: ${open.length ? open.map((r) => `${r.ID} ${brief(r.Risk)}`).join('; ') : 'none'}`);
  const props = parseProposals(readIf(path.join(dir, 'proposals.md'))).filter((p) => p.Status === 'open');
  lines.push(`open proposals: ${props.length ? props.map((p) => `${p.ID} ${brief(p.Proposal)}`).join('; ') : 'none'}`);
  for (const { file, what } of ['R', 'P'].flatMap((l) => unread(dir, l))) lines.push(`NOT READ, so not listed above: ${file}, ${what}`);
  return lines.join('\n');
}

export function metrics(dir) {
  const its = listKind(dir, 'iteration');
  const decs = listKind(dir, 'decision');
  const chs = listKind(dir, 'challenge');
  const risks = parseRisks(readIf(path.join(dir, 'risks.md')));
  const proposals = parseProposals(readIf(path.join(dir, 'proposals.md')));
  const count = (arr, f) => arr.reduce((m, x) => ((m[f(x)] = (m[f(x)] || 0) + 1), m), {});
  const hours = (a, b) => (Date.parse(b) - Date.parse(a)) / 36e5;
  const decided = decs.filter((d) => d.fm.decided && d.fm.proposed && !isAgents(d)).map((d) => hours(d.fm.proposed, d.fm.decided));
  const points = chs.flatMap((d) => parsePoints(d.sections['Points']));
  const log = readIf(path.join(dir, 'check-log.jsonl')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const hookRuns = log.filter((l) => l.source === 'hook');
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const h = health(dir);
  const info = fs.existsSync(dir) ? recordInfo(dir) : null;
  return {
    schema: info ? info.schema : null,
    iterations: count(its, (d) => d.fm.status),
    decisions: count(decs, (d) => d.fm.status),
    median_hours_proposed_to_decided: median(decided),
    decisions_by_agent: decs.filter(isAgents).length,
    decisions_recorded_after: h.after.length,
    decisions_under_60s: h.fast.length,
    challenge_points: points.length,
    challenge_outcomes: count(points.filter((p) => p.fields.Outcome), (p) => p.fields.Outcome),
    risks: count(risks, (r) => r.Status),
    proposals: count(proposals, (p) => p.Status),
    register_lines_not_read: unread(dir, 'R').length + unread(dir, 'P').length,
    small_fixes: fixes(dir).length,
    check_runs: log.length,
    check_runs_failed: log.filter((l) => !l.pass).length,
    problems_caught: log.reduce((n, l) => n + l.problems.length, 0),
    hook_runs: hookRuns.length,
    hook_blocks: hookRuns.filter((l) => !l.pass).length,
    steps_recorded_live: h.live,
    steps_reconstructed: h.reconstructed,
    steps_reconstructed_share: h.share,
    steps_sharing_timestamp: h.shared,
  };
}

// ---------- CLI ----------
// Options that always take a value: the next argument is the value even if it starts
// with "--" (a quote may), and a missing value is an error, not `true`.
const VALUE_FLAGS = new Set(['dir', 'by', 'quote', 'reason', 'owner', 'likelihood', 'impact', 'note', 'from']);
export function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    const eq = k.indexOf('=');
    if (eq >= 0) { opt[k.slice(0, eq)] = k.slice(eq + 1); continue; }
    if (VALUE_FLAGS.has(k)) {
      if (i + 1 >= argv.length) throw new Error(`--${k} needs a value`);
      opt[k] = argv[++i];
    } else opt[k] = true;
  }
  return { pos, opt };
}

const USAGE = `usage: node tracking.mjs <command> [--dir documentation]
  now                                   ISO timestamp with offset
  init                                  create the documentation folder (current schema)
  upgrade                               move a v0.1 record to the current schema; history is not rewritten
  status                                where the record stands (read first in a new session)
  new iteration|decision|challenge "Title" [--parallel]   new file from the template; prints its path
                                        --parallel: another iteration (another session's) is open; the new
                                        one records parallel_with: <its id>
  new codemap [--top]                   draft documentation/code-map.md: one row per source module (folders
                                        without source files and test subfolders as one row); --top: one row
                                        per top-level entry
  step I00N "what was done · result"     append a step line with the real time
  fix "what was wrong and changed · result"   a small fix: one line in fixes/, no iteration needed
  finish I00N                           mark an iteration done, with the finished timestamp
  decide D00N accepted|rejected --by "Name" --quote "their words" [--after]
                                        --after: the decision was made before it was written down
  decide D00N --agent --reason "why"     a small choice the agent makes alone; the human can overrule it with decide
  supersede D00N D00M                   D00N is replaced by D00M
  answer C00N-K change|keep|defer --by "Name" --quote "their words"
  risk add "text" --owner X [--likelihood L] [--impact I] [--note N]
  risk set R00N open|mitigated|accepted|closed [--note N]
  proposal add "text" [--from I00N] [--note N]
  proposal set P00N open|adopted|done|rejected [--note N]
  report [--from I00N]                  write state-report-<date>-<hhmm>.md; its iteration sections come from
                                        I00N (default: the latest finished iteration)
  renumber <file name>|R00N|P00N        two items got the same id on two branches: give this one (of two rows, the
                                        lower) the next free id, and list where the old id is mentioned
  check                                 exit 0 pass, 1 fail (problems listed), 2 cannot evaluate; warnings in brackets
  metrics                               counts for measuring the record (JSON)
Values may also be written --quote=<text>.`;

const WRITES = new Set(['init', 'upgrade', 'new', 'step', 'fix', 'finish', 'decide', 'supersede', 'answer', 'risk', 'proposal', 'renumber', 'report']);

const isMain = () => { try { return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]); } catch { return false; } };
if (process.argv[1] && isMain()) {
  try {
    const { pos, opt } = parseArgs(process.argv.slice(2));
    const dir = path.resolve(opt.dir || 'documentation');
    const [cmd, a, b, c] = pos;
    const run = () => { switch (cmd) {
      case 'now': console.log(now()); break;
      case 'init': { const made = init(dir); console.log(made.length ? made.map((f) => 'created ' + f).join('\n') : `${dir} already initialised`); break; }
      case 'upgrade': console.log(upgrade(dir)); break;
      case 'status': console.log(status(dir)); break;
      case 'new': console.log(a === 'codemap' ? codemap(dir, { top: !!opt.top }) : create(dir, a, b, { parallel: !!opt.parallel })); break;
      case 'step': console.log(step(dir, a, b)); break;
      case 'fix': console.log(fix(dir, a)); break;
      case 'finish': console.log(finishIteration(dir, a)); break;
      case 'decide':
        if (opt.agent) {
          if (b && b !== 'accepted') throw new Error('an agent can only accept an option; leave the decision open to ask the human');
          if (opt.by || opt.quote) throw new Error('--agent goes with --reason; --by and --quote are for the human');
          console.log(decideByAgent(dir, a, opt.reason)); break;
        }
        console.log(decide(dir, a, b, opt.by, opt.quote, { after: !!opt.after })); break;
      case 'supersede': console.log(supersede(dir, a, b)); break;
      case 'answer': console.log(answer(dir, a, b, opt.by, opt.quote)); break;
      case 'risk':
        if (a === 'add') console.log(riskAdd(dir, b, opt));
        else if (a === 'set') console.log(riskSet(dir, b, c, opt.note));
        else throw new Error('risk add|set');
        break;
      case 'proposal':
        if (a === 'add') console.log(proposalAdd(dir, b, opt));
        else if (a === 'set') console.log(proposalSet(dir, b, c, opt.note));
        else throw new Error('proposal add|set');
        break;
      case 'renumber': {
        const { id, old, mentions } = renumber(dir, a);
        console.log(`${old} → ${id}`);
        if (mentions.length) console.log(`${old} is still mentioned here; change those that mean ${id}:\n${mentions.map((m) => '- ' + m).join('\n')}`);
        break;
      }
      case 'report': console.log(report(dir, { from: opt.from || '' })); break;
      case 'check': {
        const r = check(dir);
        if (r.code !== 2) { const p = privacy(dir); (r.notes ||= []).push(...p.slice(0, 10), ...(p.length > 10 ? [`and ${p.length - 10} more such lines`] : [])); }
        console.log(r.code === 0 ? 'PASS' : r.code === 1 ? `FAIL (${r.problems.length})` : 'CANNOT EVALUATE');
        for (const p of r.problems) console.log('- ' + p);
        for (const n of new Set(r.notes || [])) console.log(`(${n})`);
        process.exit(r.code);
      }
      case 'metrics': console.log(JSON.stringify(metrics(dir), null, 2)); break;
      default: console.log(USAGE); process.exit(cmd ? 2 : 0);
    } };
    if (WRITES.has(cmd)) locked(dir, run); else run();
  } catch (e) {
    console.error('error: ' + e.message);
    process.exit(2);
  }
}
