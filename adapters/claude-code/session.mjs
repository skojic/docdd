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

// Folders a command names: absolute, ~, $HOME or relative to the folder it ran in.
function pathsIn(command, cwd) {
  const words = command.match(/"[^"]+"|'[^']+'|(?:\\.|[^\s"'`;|&<>()=])+/g) || [];
  return words.flatMap((w) => {
    const p = w.replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1').replace(/^~(?=\/|$)|^\$\{?HOME\}?(?=\/|$)/, os.homedir());
    return p.includes('/') && !p.includes('://') ? [real(path.resolve(cwd, p))] : [];
  });
}

export function sessionCalls(transcript, startCwd) {
  const calls = [];
  const byId = new Map();
  let text = '';
  let known = true;
  try { text = fs.readFileSync(transcript, 'utf8'); } catch { known = false; }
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
      const call = {
        from: at || -Infinity, to: Infinity, background: !!c.input?.run_in_background, commits: /\bgit\b[\s\S]*\bcommit\b/.test(command),
        paths: file ? [real(path.resolve(cwd, file))] : [cwd, ...pathsIn(command, cwd)],
      };
      calls.push(call);
      if (c.id) byId.set(c.id, call);
    }
  }
  const during = (call, t) => t >= call.from - SLACK_MS && t <= call.to + SLACK_MS;
  return {
    // Without a transcript nothing can be told apart: better to ask once too often.
    workedIn: (folder) => !known || calls.some((c) => c.paths.some((p) => within(p, folder))),
    // The file was last written while a call of this session worked in its folder.
    changed: (file, folder) => !known || calls.some((c) => c.paths.some((p) => within(p, folder)) && during(c, fs.statSync(file).mtimeMs)),
    committedAt: (folder, t) => calls.some((c) => c.commits && c.paths.some((p) => within(p, folder)) && during(c, t)),
  };
}
