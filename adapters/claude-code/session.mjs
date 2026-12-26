// What a Claude Code session wrote, in order, read from its transcript and those of its subagents.
// Only the session's own calls are judged: which paths a file tool or a shell command writes to.
// File times, commits and branches are left out on purpose, since other sessions, checkouts and merges
// move them. A script that writes files without naming them stays unseen.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const RECORD_COMMANDS = /^(?:init|upgrade|new|step|finish|decide|supersede|answer|risk|proposal|report)$/;
const real = (p) => {
  try { return fs.realpathSync(p); } catch { /* removed, or not there yet: resolve the part that exists */ }
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up), path.basename(p));
};

// ---------- shell ----------
// Splits a command into parts of words and redirects. Quotes and comments are removed; heredoc bodies are kept aside.
export function parse(command) {
  const bodies = [];
  const text = command
    .replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\n|$)/g, (_, q, tag, rest, body) => { bodies.push(body); return ` <<HEREDOC${bodies.length - 1} ${rest}\n`; })
    .replace(/\\\n/g, ' ');
  const token = /(?<=^|[\s;&|()])#[^\n]*|((?:(?<=^|[\s;&|()])\d)?(?:>>?&?|<<?<?)|&>>?)|((?:\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\$\([^)]*\)|[^\s"';&|<>()\\])+)|(&&|\|\||[;\n|&()])/g;
  const parts = [[]];
  for (const [, op, word, end] of text.matchAll(token)) {
    if (op) parts.at(-1).push({ op });
    else if (word) parts.at(-1).push({ word: word.replace(/"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|\\([\s\S])/g, (_, x, y, z) => x ?? y ?? z) });
    else if (end) parts.push([]);
  }
  return { parts: parts.filter((x) => x.length), bodies };
}

const ALL_ARGS = new Set(['touch', 'rm', 'rmdir', 'mkdir', 'tee', 'mv', 'truncate', 'patch', 'chmod']);
const LAST_ARG = new Set(['cp', 'ln', 'install', 'rsync', 'ditto']);
const SCRIPT = /^(?:python[\d.]*|node|ruby|perl|bash|sh|zsh)$/;
const SCRIPT_WRITES = /open\([^)]*,\s*(?:mode=)?["'][wax]|\.write(?:_text|_bytes|Text|File|Sync)?\b|write(?:File|_text)|appendFile|rename|unlink|shutil|rmSync|cpSync|copyFile|mkdir|>\s*\S|\bsed -i|\btee\b/;

// What a command does, as far as its text shows:
//   writes     paths it writes to, each { path, prefix, guess }; prefix marks a glob, where path is the start of
//              the name; guess a file an inline script names, which it may only read
//   worktrees  git worktrees it adds, { path, from }
//   records    folders in which it wrote a docdd record with tracking.mjs
export function shellWrites(command, start) {
  const { parts, bodies } = parse(command);
  let cwd = start;
  const writes = [], worktrees = [], records = [];
  // Shell functions that wrap tracking.mjs, named or in a variable: `t() { node $T "$@"; }`
  const held = [...command.matchAll(/\b(\w+)=["']?[^\s;"']*tracking\.mjs/g)].map((m) => m[1]);
  const wraps = (body) => /tracking\.mjs/.test(body) || held.some((v) => new RegExp(`\\$\\{?${v}\\b`).test(body));
  const wrappers = new Set([...command.matchAll(/(?:function\s+(\w+)|\b(\w+)\s*\(\s*\))\s*(?:\(\s*\))?\s*\{([^}]*)\}/g)].filter((m) => wraps(m[3])).map((m) => m[1] || m[2]));
  // Variables set in this command; a loop variable has several values. Anything else is unknown.
  const vars = new Map(['HOME', 'TMPDIR'].map((n) => [n, process.env[n] ? [process.env[n]] : []]));
  const values = (word) => {
    const m = word.match(/\$(?:\{(\w+)\}|(\w+))/);
    const known = m && vars.get(m[1] || m[2]);
    return known?.length ? known.flatMap((v) => values(word.slice(0, m.index) + v + word.slice(m.index + m[0].length))) : [word];
  };
  const at = (word) => values(word).flatMap((v) => {
    const w = v.replace(/^~(?=\/|$)/, os.homedir());
    const fixed = w.match(/^[^*?[{$`]*/)[0];
    if (!w || (!fixed && /^[$`]/.test(w))) return []; // starts with something unknown
    // An unknown variable further on: only the folder before it is known.
    if (/[$`]/.test(w[fixed.length] || '')) return [{ path: path.resolve(cwd, fixed.slice(0, fixed.lastIndexOf('/') + 1)), prefix: false }];
    return [{ path: path.resolve(cwd, fixed) + (fixed.endsWith('/') && fixed !== w ? path.sep : ''), prefix: fixed !== w }];
  });
  const add = (word, guess) => writes.push(...at(word).filter((t) => !t.path.startsWith('/dev/') && !(guess === true && t.prefix)).map((t) => (guess === true ? { ...t, guess } : t)));

  for (const tokens of parts) {
    const words = [];
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].op) { words.push(tokens[i].word); continue; }
      const target = tokens[i + 1]?.word;
      if (target === undefined) continue;
      i++; // the word after a redirect is its target
      if (/>/.test(tokens[i - 1].op) && !/[<]|>&$/.test(tokens[i - 1].op)) add(target);
    }
    for (;;) {
      const set = words[0]?.match(/^([A-Za-z_]\w*)=([\s\S]*)$/);
      if (set) vars.set(set[1], /\$\(|`/.test(set[2]) ? [] : [set[2]]);
      else if (!/^(?:do|then|else|time|sudo|command|env|\{|!)$/.test(words[0] || '')) break;
      words.shift();
    }
    const [name = '', ...rest] = words;
    const args = rest.filter((x) => x && !x.startsWith('-'));
    const tool = path.basename(values(name)[0]);
    if (name === 'for' && rest[1] === 'in') { vars.set(rest[0], rest.slice(2)); continue; }
    if (tool === 'cd') { const to = args[0] && at(args[0])[0]; if (to) cwd = to.path.replace(/(.)\/$/, '$1'); continue; }

    // docdd's own commands: `node .../tracking.mjs step I001 "..."`, the script perhaps in a variable or a function.
    const script = wrappers.has(name) ? 0 : words.findIndex((w) => /tracking\.mjs$/.test(values(w)[0]));
    if (script >= 0 && (script > 0 || wrappers.has(name) || /tracking\.mjs$/.test(tool))) {
      const own = words.slice(script + 1);
      const flag = own.findIndex((w) => /^--dir(?:=|$)/.test(w));
      const dir = flag >= 0 && (own[flag].includes('=') ? own.splice(flag, 1)[0].slice(6) : own.splice(flag, 2)[1]);
      if (RECORD_COMMANDS.test(own[0] || '')) records.push(dir ? path.dirname(at(dir)[0]?.path || cwd) : cwd);
      continue;
    }

    if (tool === 'git') {
      const here = cwd;
      let g = rest;
      while (g[0]?.startsWith('-')) { if (g[0] === '-C') cwd = at(g[1] || '.')[0]?.path || cwd; g = g.slice(/^-[Cc]$/.test(g[0]) ? 2 : 1); }
      if (g[0] === 'worktree' && g[1] === 'add') {
        const to = g.slice(2).filter((x, i, l) => !x.startsWith('-') && !/^-[bB]$/.test(l[i - 1] || ''))[0];
        worktrees.push(...(to ? at(to) : []).map((t) => ({ path: t.path, from: cwd })));
      } else if (g[0] === 'apply') add('.');
      else if (/^(?:mv|rm)$/.test(g[0] || '')) g.slice(1).filter((x) => !x.startsWith('-')).forEach((x) => add(x));
      cwd = here;
    } else if (ALL_ARGS.has(tool)) args.slice(tool === 'chmod' ? 1 : 0).forEach((x) => add(x));
    else if (LAST_ARG.has(tool)) { if (args.length > 1) add(args.at(-1)); }
    else if (/^(?:sed|perl|ruby)$/.test(tool) && rest.some((x) => /^-[a-zA-Z]*i/.test(x))) {
      // The script is the value of -e or -f, else the first argument. `-i ''` leaves an empty word, already dropped.
      const inline = (x) => /^-[a-zA-Z]*[ef]$/.test(x || '');
      const files = rest.filter((x, i) => x && !x.startsWith('-') && !inline(rest[i - 1]));
      files.slice(rest.some(inline) ? 0 : 1).forEach((x) => add(x));
    } else if (rest.some((x) => /^--(?:write|fix)$/.test(x))) add('.');
    else if (/^(?:npm|pnpm|yarn)$/.test(tool)) {
      if (/^(?:add|remove|uninstall|update|version)$/.test(args[0] || '') || (/^(?:i|install)$/.test(args[0] || '') && args.length > 1)) add('.');
    } else if (SCRIPT.test(tool)) {
      // An inline script that writes may touch the files it names: a path, or a bare name it opens or assigns.
      const inline = rest.some((x) => /^-[a-z]*[ce]$/.test(x)) ? rest.join('\n') : bodies[tokens.find((t) => /^HEREDOC\d+$/.test(t.word || ''))?.word.slice(7)] || '';
      if (SCRIPT_WRITES.test(inline)) for (const m of inline.matchAll(/["'`]([^"'`\s]*\/[^"'`\n]*)["'`]|(?:[\w.]=|\w\()\s*["'`]([\w.-]+\.\w{1,5})["'`]/g)) if (!(m[1] || m[2]).includes('://')) add(m[1] || m[2], true);
    }
  }
  return { writes, worktrees, records };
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

// The session's calls in time order: { writes, records, commits, from, to }. records: folders where docdd's own commands ran.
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
        if (call.failed && call.file) call.writes = []; // a refused edit changed nothing; a failed command may have
      }
      if (c.type !== 'tool_use') continue;
      const cwd = real(e.cwd || startCwd);
      const command = typeof c.input?.command === 'string' ? c.input.command : '';
      const file = FILE_TOOLS.has(c.name) ? c.input?.file_path || c.input?.notebook_path : '';
      if (!file && !command) continue;
      const call = { file: !!file, from: time, to: time, failed: false, writes: [], records: [], commits: /\b(?:commit|merge|rebase|cherry-pick|revert|am)\b/.test(command) };
      if (file) call.writes.push({ path: path.resolve(cwd, file) });
      else {
        const shell = shellWrites(command, cwd);
        call.writes = shell.writes;
        call.records = shell.records.map(real);
        worktrees.push(...shell.worktrees.map((w) => ({ path: real(w.path), from: real(w.from) })));
      }
      call.writes = call.writes.map((w) => ({ ...w, path: w.path.endsWith(path.sep) ? real(w.path) + path.sep : real(w.path) }));
      calls.push(call);
      if (c.id) byId.set(c.id, call);
    }
  }
  return { calls: calls.sort((a, b) => a.from - b.from), worktrees };
}

// True when one of the session's commit, merge or similar commands was running at time t.
export const committedAt = (calls, t) => calls.some((c) => c.commits && t >= c.from - 2000 && t <= c.to + 2000);
