// Ripgrep (rg) accelerator untuk grep_file & glob_file dengan fallback aman ke JS walker.
// Tidak pernah mengikuti symlink; semua hasil tetap difilter realpath + sensitiveReason di caller.
import { spawn } from 'node:child_process';
import path from 'node:path';

let rgAvailablePromise: Promise<boolean> | null = null;

export function resetRgCache(): void {
  rgAvailablePromise = null;
}

export async function hasRipgrep(): Promise<boolean> {
  if (process.env.BEOT_NO_RG === '1') return false;
  if (!rgAvailablePromise) {
    rgAvailablePromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => { if (!settled) { settled = true; resolve(ok); } };
      try {
        const child = spawn('rg', ['--version'], {
          stdio: ['ignore', 'ignore', 'ignore'],
          windowsHide: true,
        });
        const timer = setTimeout(() => { try { child.kill(); } catch { /* */ } done(false); }, 1500);
        child.on('error', () => { clearTimeout(timer); done(false); });
        child.on('close', (code) => { clearTimeout(timer); done(code === 0); });
      } catch {
        done(false);
      }
    });
  }
  return rgAvailablePromise;
}

export interface RgMatch {
  file: string;
  lineNumber: number;
  lineText: string;
}

// Jalankan rg --json untuk pencarian cepat; return null jika tidak tersedia / gagal (caller fallback ke JS).
export async function rgGrep({
  pattern,
  root,
  ignoreCase = false,
  maxMatches = 250,
  timeoutMs = 8000,
}: {
  pattern: string;
  root: string;
  ignoreCase?: boolean;
  maxMatches?: number;
  timeoutMs?: number;
}): Promise<{ matches: RgMatch[]; filesCount: number; capped: boolean } | null> {
  if (!(await hasRipgrep())) return null;

  const args = [
    '--json',
    '--no-messages',
    '--max-filesize', '1M',
    '--max-columns', '4000',
    '--glob', '!.git/**',
    '--glob', '!node_modules/**',
  ];
  if (ignoreCase) args.push('-i');
  args.push('-e', pattern, '--', root);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: { matches: RgMatch[]; filesCount: number; capped: boolean } | null) => {
      if (!settled) { settled = true; resolve(val); }
    };

    let child;
    try {
      child = spawn('rg', args, {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      return finish(null);
    }

    const matches: RgMatch[] = [];
    const seenFiles = new Set<string>();
    let capped = false;
    let buf = '';

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* */ }
      finish(null);
    }, timeoutMs);

    const processLine = (line: string) => {
      if (!line.trim()) return;
      let ev: {
        type?: string;
        data?: {
          path?: { text?: string };
          line_number?: number;
          lines?: { text?: string };
        };
      };
      try { ev = JSON.parse(line) as typeof ev; } catch { return; }
      if (ev.type !== 'match' || !ev.data?.path?.text) return;
      const abs = path.resolve(ev.data.path.text);
      seenFiles.add(abs);
      if (matches.length >= maxMatches) {
        capped = true;
        try { child.kill(); } catch { /* */ }
        return;
      }
      matches.push({
        file: abs,
        lineNumber: Number(ev.data.line_number) || 1,
        lineText: String(ev.data.lines?.text || '').replace(/\r?\n$/, ''),
      });
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        processLine(line);
        if (capped) break;
      }
    });

    child.on('error', () => { clearTimeout(timer); finish(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (buf && !capped) processLine(buf);
      // rg exit 0 = ada cocok, 1 = tidak ada cocok, 2 = error (mis. fitur regex tak didukung → fallback JS).
      if (capped || code === 0 || code === 1) {
        return finish({ matches, filesCount: seenFiles.size, capped });
      }
      finish(null);
    });
  });
}

// Jalankan rg --files untuk glob cepat; return null jika tidak tersedia / gagal (caller fallback ke JS).
export async function rgGlob({
  pattern,
  root,
  maxFiles = 600,
  timeoutMs = 8000,
}: {
  pattern: string;
  root: string;
  maxFiles?: number;
  timeoutMs?: number;
}): Promise<string[] | null> {
  if (!(await hasRipgrep())) return null;

  const args = [
    '--files',
    '--no-messages',
    '--glob', '!.git/**',
    '--glob', '!node_modules/**',
    '--glob', pattern,
    '--',
    root,
  ];

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string[] | null) => {
      if (!settled) { settled = true; resolve(val); }
    };

    let child;
    try {
      child = spawn('rg', args, {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      return finish(null);
    }

    const files: string[] = [];
    let capped = false;
    let buf = '';

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* */ }
      finish(null);
    }, timeoutMs);

    const pushLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (files.length >= maxFiles) {
        capped = true;
        try { child.kill(); } catch { /* */ }
        return;
      }
      files.push(path.resolve(trimmed));
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        pushLine(line);
        if (capped) break;
      }
    });

    child.on('error', () => { clearTimeout(timer); finish(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (buf && !capped) pushLine(buf);
      if (capped || code === 0 || code === 1) return finish(files);
      finish(null);
    });
  });
}
