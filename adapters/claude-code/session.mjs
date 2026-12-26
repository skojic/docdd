// What a Claude Code session wrote, in order, read from its transcript and those of its subagents.
// Only the session's own calls are judged: which paths a file tool or a shell command writes to.
// File times, commits and branches are left out on purpose, since other sessions, checkouts and merges
// move them. A script that writes files without naming them stays unseen.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const RECORD_COMMANDS = /\b(?:init|upgrade|new|step|finish|decide|supersede|answer|risk|proposal|report)\b/;
const real = (p) => {
  try { return fs.realpathSync(p); } catch { /* removed, or not there yet: resolve the part that exists */ }
  const up = path.dirname(p);
  return up === p ? p : path.join(real(up), path.basename(p));
};

// ---------- shell ----------
// Splits a command into parts of words. Quotes are removed; heredoc bodies are kept aside.
export function parse(command) {
  const bodies = [];
  const text = command.replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\n|$)/g, (_, q, tag, rest, body) => { bodies.push(body); return ` <<HEREDOC ${rest}\n`; });
  const parts = [[]];
  for (const m of text.matchAll(/((?:\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\$\([^)]*\)|[^\s"';&|<>()\\])+)|(\d?>>?&?|&>>?|<<?<?)|(&&|\|\||[;\n|&()])/g)) {
    if (m[3]) parts.push([]);
    else parts.at(-1).push(m[2] ? { op: m[2] } : { word: m[1].replace(/"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|\\([\s\S])/g, (_, a, b, c) => a ?? b ?? c) });
  }
  return { parts: parts.filter((p) => p.length), bodies };
}

const ALL_ARGS = new Set(['touch', 'rm', 'rmdir', 'mkdir', 'tee', 'mv', 'truncate', 'patch', 'chmod', 'unzip', 'tar']);
const LAST_ARG = new Set(['cp', 'ln', 'install', 'rsync', 'ditto']);
const SCRIPT = /^(?:python[\d.]*|node|ruby|perl|bash|sh|zsh)$/;
const SCRIPT_WRITES = /open\([^)]*,\s*(?:mode=)?["'][wax]|\.write(?:_text|_bytes|Text|File|Sync)?\b|write(?:File|_text)|appendFile|rename|unlink|shutil|rmSync|cpSync|copyFile|mkdir|>\s*\S|\bsed -i|\btee\b/;

// The paths a command writes to, each { path, prefix }: prefix marks a glob, where path is only the start of the name.
// Also where it adds git worktrees, and in which folders it ran docdd's own commands.
export function shellWrites(command, start) {
  const { parts, bodies } = parse(command);
  let cwd = start;
  const writes = [], worktrees = [], ran = [cwd];
  const at = (word) => {
    const w = word.replace(/^~(?=\/|$)|^\$\{?HOME\}?(?=\/|$)/, os.homedir());
    const fixed = w.match(/^[^*?[{$`]*/)[0];
    return { path: path.resolve(cwd, fixed) + (fixed.endsWith('/') && fixed !== w ? path.sep : ''), prefix: fixed !== w, variable: /[$`]/.test(w) };
  };
  const named = () => parts.flat().map((t) => t.word).filter((w) => w && /\//.test(w) && !/:\/\//.test(w)).map(at);
  for (const tokens of parts) {
    const add = (t) => { if (!t.path.startsWith('/dev/')) writes.push(...(t.variable ? [t, ...named()] : [t])); };
    const words = [];
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].op) { words.push(tokens[i].word); continue; }
      const target = tokens[i + 1]?.word;
      if (target !== undefined) i++;
      if (/>/.test(tokens[i - (target !== undefined ? 1 : 0)].op) && !/&$/.test(tokens[i - (target !== undefined ? 1 : 0)].op) && target) add(at(target));
    }
    while (/^(?:[A-Za-z_]\w*=.*|do|then|else|time|sudo|command|env|\{|!)$/s.test(words[0] || '')) words.shift();
    const [name = '', ...rest] = words;
    const args = rest.filter((a) => !a.startsWith('-'));
    const tool = path.basename(name);
    if (tool === 'cd' && args[0]) { cwd = at(args[0]).path; ran.push(cwd); continue; }
    if (tool === 'git') {
      const here = cwd;
      let a = rest;
      while (a[0]?.startsWith('-')) { if (a[0] === '-C') cwd = at(a[1] || '.').path; a = a.slice(/^-[Cc]$/.test(a[0]) ? 2 : 1); }
      if (a[0] === 'worktree' && a[1] === 'add') {
        const named2 = a.slice(2).filter((x, i, l) => !x.startsWith('-') && !/^-[bB]$/.test(l[i - 1] || ''));
        if (named2[0]) worktrees.push({ path: at(named2[0]).path, from: cwd });
      } else if (/^(?:apply|mv|rm)$/.test(a[0] || '')) (a[0] === 'apply' ? ['.'] : a.slice(1).filter((x) => !x.startsWith('-'))).forEach((x) => add(at(x)));
      cwd = here;
      continue;
    }
    const inPlace = /^(?:sed|perl|ruby)$/.test(tool) && rest.some((a) => /^-[a-zA-Z]*i/.test(a));
    if (ALL_ARGS.has(tool)) args.forEach((a) => add(at(a)));
    else if (LAST_ARG.has(tool) && args.length > 1) add(at(args.at(-1)));
    else if (inPlace) args.filter((a, i) => i > 0 || !/^(?:s|y)?[/|,#]|^\d*[acdip]?$/.test(a)).forEach((a) => add(at(a)));
    else if (rest.some((a) => /^--(?:write|fix)$/.test(a)) || (/^(?:npm|pnpm|yarn)$/.test(tool) && /^(?:add|remove|uninstall|update|version)$/.test(args[0] || '') )) add(at('.'));
    else if (SCRIPT.test(tool)) {
      // An inline script that writes may touch every path it or its command names.
      const inline = rest.some((a) => /^-[a-z]*[ce]$/.test(a)) ? rest.join('\n') : tokens.some((t) => t.word === 'HEREDOC' || t.op === '<<') ? bodies.join('\n') : '';
      if (SCRIPT_WRITES.test(inline)) {
        writes.push(...named());
        for (const m of inline.matchAll(/["'`]([^"'`\s]*\/[^"'`\n]*|[\w.-]+\.\w{1,5})["'`]/g)) if (!m[1].includes('://')) writes.push(at(m[1]));
      }
    }
  }
  return { writes, worktrees, ran };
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
      }
      if (c.type !== 'tool_use') continue;
      const cwd = real(e.cwd || startCwd);
      const command = typeof c.input?.command === 'string' ? c.input.command : '';
      const file = FILE_TOOLS.has(c.name) ? c.input?.file_path || c.input?.notebook_path : '';
      if (!file && !command) continue;
      const call = { from: time, to: time, failed: false, writes: [], records: [], commits: /\b(?:commit|merge|rebase|cherry-pick|revert|am)\b/.test(command) };
      if (file) call.writes.push({ path: path.resolve(cwd, file) });
      else {
        const shell = shellWrites(command, cwd);
        call.writes = shell.writes;
        if (/tracking\.mjs/.test(command) && RECORD_COMMANDS.test(command.replace(/tracking\.mjs/g, ''))) call.records = shell.ran.map(real);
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
