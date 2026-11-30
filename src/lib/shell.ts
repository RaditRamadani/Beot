// Tool shell: perintah dijalankan dengan izin pengguna + daftar tolak-keras.
import { spawn, type ChildProcess } from 'node:child_process';
import type { PermissionMode, ShellEnvMode, ToolDefinition, ToolResult } from '../types.js';

const MAX_OUT = 60_000;
const MAX_TIMEOUT = 120_000;

// Tidak bisa di-allow: pola yang berpotensi merusak sistem.
const DENY = [
  /\brm\s+(-[a-z]+\s+)*\/(\s|$)/i,
  /\bformat\s+[a-z]:/i,
  /\bshutdown\b/i,
  /\bdiskpart\b/i,
  /\bmkfs(\.|\s)/i,
  /\bdd\s+[^|]*of=\/dev\//i,
  /(curl|wget)[^|]*\|\s*(sh|bash|zsh)\b/i,
  /\bdel\s+\/[fsq]\b[^|]*[a-z]:\\/i,
  /\brd\s+\/s\b[^|]*[a-z]:\\/i,
  /:\(\)\s*\{/,
];

export function buildShellTool(): ToolDefinition[] {
  return [{
    type: 'function',
    function: {
      name: 'bash',
      description: 'Jalankan satu perintah shell di folder kerja (mis. npm test, git status, node --check). Pengguna diminta izin kecuali mode shell = allow.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Perintah lengkap, satu baris.' },
          timeout_ms: { type: 'number', description: 'Batas waktu milidetik (default 30000, maks 120000).' },
        },
        required: ['command'],
      },
    },
  }];
}

function killTree(child: ChildProcess): void {
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else if (child.pid) {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    try { child.kill('SIGKILL'); } catch { /* sudah mati */ }
  }
}

const clean = (s: unknown) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
const shorten = (cmd: string) => (cmd.length > 46 ? `${cmd.slice(0, 43)}…` : cmd);

// Lingkungan untuk perintah shell: default buang variabel yang terlihat seperti kredensial.
export function shellEnv(mode: ShellEnvMode = 'clean', base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (mode === 'full') return { ...base };
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (/(KEY|TOKEN|SECRET|PASS|CRED|AUTH|BEOT_|COOKIE|SESSION|PRIVATE|DATABASE_URL|REDIS_URL|MONGO_URI|AWS_|GITHUB_|GH_)/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export interface ShellToolOpts {
  cwd?: string;
  planning?: boolean;
  headless?: boolean;
  shellMode?: PermissionMode;
  shellEnv?: ShellEnvMode;
  confirmShell?: (cmd: string) => Promise<boolean>;
}

export async function runShellTool(args: { command?: unknown; timeout_ms?: unknown } = {}, opts: ShellToolOpts = {}): Promise<ToolResult> {
  const cmd = String(args.command || '').trim();
  if (!cmd) throw new Error('command wajib diisi.');
  if (cmd.length > 400) throw new Error('Perintah terlalu panjang (maks 400 karakter).');
  if (DENY.some((re) => re.test(cmd))) throw new Error('Perintah diblokir: berpotensi merusak sistem.');

  if (opts.headless) throw new Error('Mode headless: tool shell dinonaktifkan.');
  if (opts.shellMode === 'deny') throw new Error('Tool shell dimatikan (config shell = deny).');
  if (opts.planning) throw new Error('Mode plan: menjalankan perintah shell dinonaktifkan.');
  const mode = opts.shellMode || 'ask';
  if (mode === 'ask') {
    const yes = opts.confirmShell ? await opts.confirmShell(cmd) : false;
    if (!yes) return { content: 'DIBATALKAN: pengguna menolak menjalankan perintah.', refused: true, note: `batal ${shorten(cmd)}` };
  }

  const timeout = Math.min(MAX_TIMEOUT, Math.max(1000, Number(args.timeout_ms) || 30_000));
  return await new Promise<ToolResult>((resolve) => {
    let out = '';
    let cut = false;
    let timedOut = false;
    let child: ChildProcess;
    try {
      child = spawn(cmd, {
        shell: true,
        cwd: opts.cwd,
        env: shellEnv(opts.shellEnv || 'clean'),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      return resolve({ error: `Gagal menjalankan: ${err instanceof Error ? err.message : String(err)}` });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeout);

    const push = (buf: Buffer) => {
      if (cut) return;
      out += clean(String(buf));
      if (out.length > MAX_OUT) {
        out = out.slice(0, MAX_OUT);
        cut = true;
      }
    };
    child.stdout?.on('data', push);
    child.stderr?.on('data', push);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ error: `Gagal menjalankan: ${err.message}` });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const body = out.trimEnd();
      if (timedOut) {
        return resolve({ error: `Perintah dihentikan setelah ${Math.round(timeout / 1000)} dtk (timeout).`, note: `timeout ${shorten(cmd)}` });
      }
      const status = code === 0 ? 'ok' : `exit ${code}${signal ? ` · ${signal}` : ''}`;
      const text = body ? `${status}\n${body}` : status;
      resolve({
        content: cut ? `${text}\n… output dipotong (${MAX_OUT} karakter)` : text,
        note: `jalan ${shorten(cmd)}`,
      });
    });
  });
}
