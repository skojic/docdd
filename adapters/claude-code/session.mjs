// What a Claude Code session did, read from its transcript: which folders it wrote in, and when.
// Another session may be working in the same folders; its changes are not this one's to record.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SLACK_MS = 2000; // clocks and file systems round
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ_ONLY = /^(?:cd|ls|cat|head|tail|grep|rg|find(?!.*-(?:delete|exec))|wc|sed -n|diff|cmp|stat|file|du|pwd|echo|printf|which|jq|test|\[|true|sort|uniq|cut|git (?:-C \S+ )?(?:log|status|diff|show|fetch|branch$|rev-parse|ls-files|worktree list)|node \S*tracking\.mjs (?:status|check|metrics|now))(?:\s|$)/;
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const within = (p, folder) => p === folder || p.startsWith(folder + path.sep);

// True when a shell command only looks: no redirect to a file, and every part is a known reader.
export function readsOnly(command) {
  const bare = command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => (/[;&|<>\n]/.test(q) ? 'Q' : q)).replace(/\d?>\s*(?:\/dev\/null|&\d)/g, '');
  if (/>/.test(bare)) return false;
  return bare.split(/&&|\|\||[;\n|&]/).map((s) => s.trim().replace(/^(?:[A-Z_]+=\S*\s+)+/, '')).filter(Boolean).every((s) => READ_ONLY.test(s));
}

// Folders a command works in: where it runs, where it goes with cd, and every path it names
// (absolute, ~, $HOME or relative). A glob stands for the folder before it. places: where it ran or went.
function pathsIn(command, start) {
  let cwd = start;
  const found = [cwd];
  const places = [cwd];
  const words = command.match(/"[^"]+"|'[^']+'|(?:\\.|[^\s"'`;|&<>()=])+|[;\n|&]/g) || [];
  words.forEach((w, i) => {
    const p = w.replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1').replace(/^~(?=\/|$)|^\$\{?HOME\}?(?=\/|$)/, os.homedir());
    const goesTo = words[i - 1] === 'cd' || (words[i - 1] === '-C' && words[i - 2] === 'git');
    if (!(goesTo || p.includes('/') || p === '..') || p.includes('://') || /^[;\n|&]$/.test(p)) return;
    const fixed = p.match(/^[^*?[{$]*/)[0];
    const full = real(path.resolve(cwd, fixed === p ? p : fixed.slice(0, fixed.lastIndexOf('/') + 1)));
    found.push(full);
    if (goesTo) places.push(full);
    if (words[i - 1] === 'cd') cwd = full;
  });
  return { paths: found, places };
}

// The session's own transcript and those of its subagents, in <session>/subagents/.
function transcripts(file) {
  const texts = [fs.readFileSync(file, 'utf8')];
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  const add = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) add(path.join(d, e.name));
      else if (e.name.endsWith('.jsonl')) try { texts.push(fs.readFileSync(path.join(d, e.name), 'utf8')); } catch { /* removed meanwhile */ }
    }
  };
  add(dir);
  return texts.join('\n');
}

// A command that writes the record, not one that merely commits it.
const recordsWork = (command) => /tracking\.mjs|\bdocumentation\//.test(command.split(/&&|\|\||[;\n]/).filter((s) => !/^\s*git\s/.test(s)).join('\n'));

export function sessionCalls(transcript, startCwd) {
  const calls = [];
  const byId = new Map();
  let text = '';
  let known = true;
  try { text = transcripts(transcript); } catch { known = false; }
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const at = Date.parse(e.timestamp || '');
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c.type === 'tool_result' && byId.has(c.tool_use_id)) {
        const call = byId.get(c.tool_use_id);
        // A background command returns at once and keeps writing.
        if (!call.background) call.to = at || Infinity;
      }
      if (c.type !== 'tool_use') continue;
      const cwd = real(e.cwd || startCwd);
      const command = typeof c.input?.command === 'string' ? c.input.command : '';
      const file = FILE_TOOLS.has(c.name) ? c.input?.file_path || c.input?.notebook_path : '';
      if (!file && (!command || readsOnly(command))) continue;
      const target = file ? real(path.resolve(cwd, file)) : '';
      const { paths, places } = file ? { paths: [target], places: [path.dirname(target)] } : pathsIn(command, cwd);
      const call = {
        from: at || -Infinity, to: Infinity, background: !!c.input?.run_in_background, paths,
        commits: /\b(?:commit|merge|rebase|cherry-pick|revert|am)\b/.test(command),
        records: file ? paths[0].includes(`${path.sep}documentation${path.sep}`) : recordsWork(command),
        // A worktree that was removed after its branch was merged.
        gone: places.some((p) => !fs.existsSync(p)),
      };
      calls.push(call);
      if (c.id) byId.set(c.id, call);
    }
  }
  const during = (call, t) => t >= call.from - SLACK_MS && t <= call.to + SLACK_MS;
  // A worktree may lie inside another checkout: a path belongs to the deepest folder that holds it.
  let folders = [];
  const holds = (folder, p) => within(p, folder) && !folders.some((f) => f !== folder && within(f, folder) && within(p, f));
  const names = (call, folder) => call.paths.some((p) => holds(folder, p));
  // A command on a parent folder may have reached this one; the time of the change decides.
  const reaches = (call, folder) => call.paths.some((p) => holds(folder, p) || within(folder, p));
  return {
    tellApart: (all) => { folders = all; },
    known, // without a transcript nothing can be told apart: better to ask once too often
    workedIn: (folder) => !known || calls.some((c) => names(c, folder)),
    // Something in the folder that was last written at t was written by this session.
    changed: (folder, t) => !known || calls.some((c) => reaches(c, folder) && during(c, t)),
    committedAt: (folder, t) => calls.some((c) => c.commits && (reaches(c, folder) || c.gone) && during(c, t)),
    recordedAt: (folders) => calls.filter((c) => c.records && (c.gone || folders.some((f) => names(c, f))))
      .reduce((t, c) => Math.max(t, Number.isFinite(c.to) ? c.to : Number.isFinite(c.from) ? c.from : 0), 0),
  };
}
