// What a Claude Code session wrote, in order, read from its transcript and those of its subagents.
// Only the session's own calls are judged: which paths a file tool or a shell command writes to.
// File times, commits and branches are left out on purpose, since other sessions, checkouts and merges
// move them. A script that writes files without naming them stays unseen. What a command's text says it
// writes is a claim; the Stop hook checks it against the files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inside, projectName } from '../../scripts/links.mjs';

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const RECORD_COMMANDS = /^(?:init|upgrade|new|step|fix|finish|decide|supersede|answer|risk|proposal|renumber|report)$/;
export const real = (p) => {
  try { return fs.realpathSync.native(p); } catch { /* removed, or not there yet: resolve the part that exists */ }
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up), path.basename(p));
};

// ---------- shell ----------
// Splits a command into parts of words and redirects, with the brackets of subshells between them. Quotes and comments are removed; heredoc bodies are kept aside.
export function parse(command) {
  const bodies = [];
  const text = command
    .replace(/(?<!<)<<-?\s*(["']?)([^\s"'<>;&|()]+)\1([^\n]*)\n((?:[^\n]*\n)*?)[ \t]*\2(?=\n|$)/g, (_, q, tag, rest, body) => { bodies.push(body); return ` <<HEREDOC${bodies.length - 1} ${rest}\n`; })
    .replace(/\\\n/g, ' ');
  const token = /(?<=^|[\s;&|()])#[^\n]*|((?:(?<=^|[\s;&|()])\d)?(?:>>?[&|]?|<<?<?)|&>>?)|((?:\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\$\([^)]*\)|[^\s"';&|<>()\\])+)|(&&|\|\||[;\n|&()])/g;
  const parts = [[]];
  for (const [, op, word, end] of text.matchAll(token)) {
    if (op) parts.at(-1).push({ op });
    else if (word) parts.at(-1).push({ word: word.replace(/"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|\\([\s\S])/g, (_, x, y, z) => x ?? y ?? z) });
    else if (/[()]/.test(end || '')) parts.push([{ group: end }], []);
    else if (end) parts.push([]);
  }
  return { parts: parts.filter((x) => x.length), bodies };
}

const ALL_ARGS = new Set(['touch', 'rm', 'rmdir', 'mkdir', 'tee', 'mv', 'truncate', 'patch', 'chmod']);
const LAST_ARG = new Set(['cp', 'ln', 'install', 'rsync', 'ditto']);
const SCRIPT = /^(?:python[\d.]*|node|ruby|perl)$/;
const SCRIPT_WRITES = /open\([^)]*,\s*(?:mode=)?["'][wax]|\.write(?:_text|_bytes|Text|File|Sync)?\b|write(?:File|_text)|appendFile|rename|unlink|shutil|rmSync|cpSync|copyFile|mkdir/;
// Words before a command that do not change what it writes.
const BEFORE = /^(?:do|then|else|if|elif|while|until|time|sudo|command|env|exec|nohup|nice|timeout|export|declare|local|readonly|typeset|\{|!)$/;
export const NOWHERE = '/unknown-folder'; // where a command is after `cd` to a place its text does not tell

// What a command does, as far as its text shows:
//   writes     paths it writes to, each { path, prefix, guess }; prefix marks a glob, where path is the start of
//              the name; guess a file an inline script names, which it may only read
//   worktrees  git worktrees it adds, { path, from }
//   records    folders in which it wrote a docdd record with tracking.mjs; NOWHERE when the text does not tell
//   commits    commits it makes, { folder, subject }; the subject is '' when the text does not tell
//   runs       script files it runs, by their path
export function shellWrites(command, start, known = []) {
  const { parts, bodies } = parse(command);
  let cwd = start;
  const writes = [], worktrees = [], records = [], commits = [], runs = [];
  // Shell functions that wrap tracking.mjs, named or in a variable: `t() { node $T "$@"; }`
  const held = [...command.matchAll(/\b(\w+)=["']?[^\s;"']*tracking\.mjs/g)].map((m) => m[1]);
  const wraps = (body) => /tracking\.mjs/.test(body) || held.some((v) => new RegExp(`\\$\\{?${v}\\b`).test(body));
  const wrappers = new Set([...command.matchAll(/(?:function\s+(\w+)|\b(\w+)\s*\(\s*\))\s*(?:\(\s*\))?\s*\{([^}]*)\}/g)].filter((m) => wraps(m[3])).map((m) => m[1] || m[2]));
  // Variables set in this command; a loop variable has several values. Anything else is unknown.
  const vars = new Map(['HOME', 'TMPDIR'].map((n) => [n, process.env[n] ? [process.env[n]] : []]).concat(known));
  // Every use of a variable in a word has the same value; the limits keep long loops cheap.
  const values = (word) => {
    let all = [word];
    for (const n of new Set([...word.matchAll(/\$(?:\{(\w+)\}|(\w+))/g)].map((m) => m[1] || m[2]))) {
      const known = vars.get(n);
      if (known?.length) all = all.flatMap((w) => known.map((v) => w.replace(new RegExp(`\\$(?:\\{${n}\\}|${n}\\b)`, 'g'), () => v))).filter((w) => w.length < 4096).slice(0, 200);
    }
    return all;
  };
  const at = (word) => values(word).flatMap((v) => {
    const w = v.replace(/^~(?=\/|$)/, os.homedir());
    const fixed = w.match(/^[^*?[{$`]*/)[0];
    if (!w || (!fixed && /^[$`]/.test(w))) return []; // starts with something unknown
    // An unknown variable further on: only the folder before it is known.
    if (/[$`]/.test(w[fixed.length] || '')) return [{ path: path.resolve(cwd, fixed.slice(0, fixed.lastIndexOf('/') + 1)), prefix: false, cut: true }];
    return [{ path: path.resolve(cwd, fixed) + (fixed.endsWith('/') && fixed !== w ? path.sep : ''), prefix: fixed !== w }];
  });
  const add = (word, guess) => writes.push(...at(word).filter((t) => !t.path.startsWith('/dev/') && !t.path.startsWith(NOWHERE) && !(guess === true && t.prefix)).map((t) => (guess === true ? { ...t, guess } : t)));

  const outer = [];
  for (const tokens of parts) {
    if (tokens[0].group) { // a cd inside brackets ends with them
      if (tokens[0].group === '(') outer.push(cwd); else cwd = outer.pop() ?? cwd;
      continue;
    }
    const words = [];
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].op) { words.push(tokens[i].word); continue; }
      const target = tokens[i + 1]?.word;
      if (target === undefined) continue;
      i++; // the word after a redirect is its target
      if (/>/.test(tokens[i - 1].op) && !tokens[i - 1].op.includes('<') && !(tokens[i - 1].op.endsWith('>&') && /^(?:\d+|-)$/.test(target))) add(target);
    }
    for (;;) {
      const set = words[0]?.match(/^([A-Za-z_]\w*)=([\s\S]*)$/);
      if (set) vars.set(set[1], /\$\(|`/.test(set[2]) ? [] : values(set[2]));
      else if (words[0] === 'function') words.shift(); // and its name
      else if (!BEFORE.test(words[0] || '')) break;
      const word = words.shift();
      if (!set && /^(?:env|nice|timeout|sudo|export|declare|local|readonly|typeset)$/.test(word)) while (/^-|^\d+(?:\.\d+)?[smhd]?$/.test(words[0] || '')) words.shift();
    }
    const [name = '', ...rest] = words;
    const args = rest.filter((x) => x && !x.startsWith('-'));
    const tool = path.basename(values(name)[0] || '');
    if (name === 'for' && rest[1] === 'in') { vars.set(rest[0], rest.slice(2, 202).flatMap(values).slice(0, 200)); continue; }
    if (tool === 'cd') {
      const to = at(args[0] || '~')[0];
      cwd = to && !to.cut && rest[0] !== '-' ? to.path.replace(/(.)\/$/, '$1') : NOWHERE;
      continue;
    }

    // docdd's own commands: `node .../tracking.mjs step I001 "..."`, the script perhaps in a variable or a function.
    const script = wrappers.has(name) ? 0 : words.findIndex((w) => /tracking\.mjs$/.test(values(w)[0] || ''));
    if (script >= 0 && (script > 0 || wrappers.has(name) || /tracking\.mjs$/.test(tool))) {
      const own = words.slice(script + 1);
      const flag = own.findIndex((w) => /^--dir(?:=|$)/.test(w));
      const dir = flag >= 0 && (own[flag].includes('=') ? own.splice(flag, 1)[0].slice(6) : own.splice(flag, 2)[1]);
      if (RECORD_COMMANDS.test(own[0] || '')) {
        const to = dir && at(dir)[0];
        records.push(!dir ? cwd : to && !to.cut ? path.dirname(to.path) : NOWHERE);
      }
      continue;
    }

    // `./record.sh step ...`, `bash record.sh`, `. record.sh`
    const ran = /^(?:bash|sh|zsh|source|\.)$/.test(name) || SCRIPT.test(tool) ? args[0] : name;
    if (ran && (ran !== name || values(ran)[0]?.includes('/'))) runs.push(...at(ran).filter((t) => !t.cut && !t.prefix && !t.path.startsWith(NOWHERE)).map((t) => t.path));

    if (tool === 'git') {
      const here = cwd;
      let g = rest;
      while (g[0]?.startsWith('-')) { if (g[0] === '-C') cwd = at(g[1] || '.')[0]?.path || NOWHERE; g = g.slice(/^-[Cc]$/.test(g[0]) ? 2 : 1); }
      if (g[0] === 'worktree' && g[1] === 'add') {
        const to = g.slice(2).filter((x, i, l) => !x.startsWith('-') && !/^-[bB]$/.test(l[i - 1] || ''))[0];
        worktrees.push(...(to ? at(to) : []).filter((t) => !t.cut).map((t) => ({ path: t.path, from: cwd })));
      } else if (/^(?:commit|merge|rebase|cherry-pick|revert|am|pull)$/.test(g[0] || '')) {
        const i = g.findIndex((x) => /^(?:-[a-zA-Z]*m|--message)$/.test(x));
        const text = i > 0 ? values(g[i + 1] || '')[0] || '' : g.find((x) => x.startsWith('--message='))?.slice(10) || '';
        const here = text.match(/<<HEREDOC(\d+)/);
        commits.push({ folder: cwd, subject: (here ? bodies[here[1]] || '' : text).trim().split('\n')[0] });
      }
      else if (g[0] === 'apply') add('.');
      else if (/^(?:mv|rm)$/.test(g[0] || '')) g.slice(1).filter((x) => !x.startsWith('-')).forEach((x) => add(x));
      cwd = here;
    } else if (tool === 'gh' && args[0] === 'pr' && args[1] === 'merge') commits.push({ folder: cwd, subject: '' });
    else if (tool === 'patch' && !args.length) add('.');
    else if (/^(?:cp|mv|ln|install)$/.test(tool) && rest.some((x) => /^(?:-t|--target-directory)/.test(x))) { // the target comes first
      const i = rest.findIndex((x) => /^(?:-t|--target-directory)/.test(x));
      const to = rest[i].replace(/^(?:-t|--target-directory=?)/, '') || rest[i + 1];
      if (to) add(to);
      if (tool === 'mv') args.filter((x) => x !== to).forEach((x) => add(x));
    } else if (ALL_ARGS.has(tool)) args.slice(tool === 'chmod' ? 1 : 0).forEach((x) => add(x));
    else if (LAST_ARG.has(tool)) { if (args.length > 1 && !/^(?:[\w.-]+@)?[\w.-]+:/.test(args.at(-1))) add(args.at(-1)); } // host:path is another machine
    else if (/^(?:sed|perl|ruby)$/.test(tool) && rest.some((x) => /^(?:-[a-zA-Z0-9]*i|--in-place)/.test(x) && !/^-[MI]/.test(x))) {
      // The script is the value of -e or -f, else the first argument. `-i ''` leaves an empty word, already dropped.
      const inline = (x) => /^-[a-zA-Z0-9]*[ef]$/.test(x || '');
      const files = rest.filter((x, i) => x && !x.startsWith('-') && !inline(rest[i - 1]));
      files.slice(rest.some(inline) ? 0 : 1).forEach((x) => add(x));
    } else if (rest.some((x) => /^--(?:write|fix)$/.test(x))) add('.');
    else if (/^(?:npm|pnpm|yarn)$/.test(tool) && !rest.some((x) => /^(?:-g|--global)$/.test(x))) {
      if (/^(?:add|remove|uninstall|update|version)$/.test(args[0] || '') || (/^(?:i|install)$/.test(args[0] || '') && args.length > 1)) add('package.json');
    } else if (/^(?:bash|sh|zsh|eval)$/.test(tool)) { // a command inside a command
      const c = rest.findIndex((x) => /^-[a-z]*c$/.test(x));
      const inner = tool === 'eval' ? rest.join(' ') : c >= 0 ? rest[c + 1] : bodies[tokens.find((t) => /^HEREDOC\d+$/.test(t.word || ''))?.word.slice(7)];
      if (inner && inner.length < command.length) {
        const r = shellWrites(inner, cwd, [...vars]);
        writes.push(...r.writes); worktrees.push(...r.worktrees); records.push(...r.records); commits.push(...r.commits); runs.push(...r.runs);
      }
    } else if (SCRIPT.test(tool)) {
      // An inline script that writes may touch the files it names: a path, or a bare name it opens or assigns.
      const inline = rest.some((x) => /^-[a-z]*[ce]$/.test(x)) ? rest.join('\n') : bodies[tokens.find((t) => /^HEREDOC\d+$/.test(t.word || ''))?.word.slice(7)] || '';
      if (SCRIPT_WRITES.test(inline)) for (const m of inline.matchAll(/["'`]([^"'`\s]*\/[^"'`\n]*)["'`]|(?:[\w.]=|\w\()\s*["'`]([\w.-]+\.\w{1,5})["'`]/g)) if (!(m[1] || m[2]).includes('://')) add(m[1] || m[2], true);
    }
  }
  return { writes, worktrees, records, commits, runs };
}

// ---------- transcript ----------
function transcripts(file) {
  const texts = [fs.readFileSync(file, 'utf8')];
  const add = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) add(path.join(d, e.name));
      else if (e.name.endsWith('.jsonl')) try { texts.push(fs.readFileSync(path.join(d, e.name), 'utf8')); } catch { /* removed meanwhile */ }
    }
  };
  add(path.join(file.replace(/\.jsonl$/, ''), 'subagents'));
  return texts.join('\n');
}

// The session's calls in time order: { writes, records, commits, runs, made, from, to }. records are folders; made
// holds the hashes git printed for new commits: `[main 1a2b3c4] subject`.
export function sessionCalls(transcript, startCwd) {
  const calls = [];
  const worktrees = [];
  const byId = new Map();
  let text = '';
  try { text = transcripts(transcript); } catch { /* no transcript: nothing known */ }
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const time = Date.parse(e.timestamp || '') || 0;
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c.type === 'tool_result' && byId.has(c.tool_use_id)) {
        const call = byId.get(c.tool_use_id);
        call.to = time;
        call.failed = !!c.is_error;
        const said = typeof c.content === 'string' ? c.content : (Array.isArray(c.content) ? c.content : []).map((x) => x?.text || '').join('\n');
        if (call.commits.length) call.made = [...said.matchAll(/^\[[^\]\n]* ([0-9a-f]{7,40})\]/gm)].map((m) => m[1]);
        if (call.failed && call.file) call.writes = []; // a refused edit changed nothing; a failed command may have
      }
      if (c.type !== 'tool_use') continue;
      const cwd = real(e.cwd || startCwd);
      const command = typeof c.input?.command === 'string' ? c.input.command : '';
      const file = FILE_TOOLS.has(c.name) ? c.input?.file_path || c.input?.notebook_path : '';
      if (!file && !command) continue;
      const call = { file: !!file, from: time, to: time, failed: false, writes: [], records: [], commits: [], runs: [], made: [] };
      if (file) call.writes.push({ path: path.resolve(cwd, file) });
      else {
        let shell = { writes: [], worktrees: [], records: [], commits: [], runs: [] };
        try { shell = shellWrites(command, cwd); } catch { /* a command it cannot read must not stop the hook */ }
        call.writes = shell.writes;
        call.records = shell.records.map(real);
        call.runs = shell.runs;
        call.commits = shell.commits.map((x) => ({ ...x, folder: real(x.folder) }));
        worktrees.push(...shell.worktrees.map((w) => ({ path: real(w.path), from: real(w.from) })));
      }
      call.writes = call.writes.map((w) => ({ ...w, path: w.path.endsWith(path.sep) ? real(w.path) + path.sep : real(w.path) }));
      calls.push(call);
      if (c.id) byId.set(c.id, call);
    }
  }
  return { calls: calls.sort((a, b) => a.from - b.from), worktrees };
}

// True when this session made the commit { hash, subject, at } in one of these folders, or in a worktree made
// from one. Being busy there at the time is no proof, as others commit meanwhile: git must have printed the
// hash, or the session's command must carry the same subject.
export const madeBy = ({ calls, worktrees }, commit, folders) => {
  const all = [...folders, ...worktrees.filter((w) => folders.some((f) => inside(w.from, f))).map((w) => w.path)];
  return calls.some((c) => c.made.some((h) => commit.hash.startsWith(h))
    || (commit.at >= c.from - 2000 && commit.at <= c.to + 2000 && c.commits.some((x) => x.subject && x.subject === commit.subject && all.some((f) => inside(x.folder, f) || inside(f, x.folder)))));
};

// The folder a session works for when its own is gone, as after a merged worktree is removed: the project the
// worktree was made from, by the command, or by its place in .worktrees/<project>-<branch> or inside the project.
export function homeOf(cwd, transcript) {
  const at = real(cwd);
  if (fs.existsSync(at)) return at;
  const made = sessionCalls(transcript, at).worktrees.find((w) => inside(at, w.path) && fs.existsSync(w.from));
  if (made) return made.from;
  const segments = at.split(path.sep);
  const n = segments.findLastIndex((x, i) => /^\.?worktrees$/.test(x) && i + 1 < segments.length);
  let base = n > 0 ? segments.slice(0, n).join(path.sep) : path.dirname(at);
  if (n > 0) {
    let names = [];
    try { names = fs.readdirSync(base); } catch { /* gone or not readable */ }
    const name = projectName(segments[n + 1]);
    const project = names.filter((x) => name.startsWith(`${projectName(x)}-`)).sort((a, b) => b.length - a.length)[0];
    if (project) return path.join(base, project);
  }
  while (!fs.existsSync(base)) base = path.dirname(base);
  return base;
}
