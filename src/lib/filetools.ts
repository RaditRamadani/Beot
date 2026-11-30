// Tool file ala agent: list_dir, read_file, write_file, edit_file, grep_file, glob_file.
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readDoc, readTextRange, MAX_BYTES } from './readfile.js';
import { HOME_DIR } from './config.js';
import { rgGrep, rgGlob } from './rg.js';
import type { ToolDefinition, ToolResult } from '../types.js';

const MAX_WRITE_CHARS = 200_000;
const SKIP = new Set(['.git', 'node_modules']);
const SKIP_DIRS = new Set(['.git', 'node_modules']);

export interface OutsideError extends Error {
  outside?: boolean;
}

export interface FileToolOpts {
  cwd?: string;
  extras?: string[];
  allowWrite?: boolean;
  confirmWrite?: (rel: string, content: string, oldText?: string | null) => Promise<boolean>;
  onOutside?: (abs: string) => Promise<boolean>;
}

export function buildFileTools(): ToolDefinition[] {
  return [
    {
      type: 'function',
      function: {
        name: 'list_dir',
        description: 'Lihat isi folder di dalam folder kerja. Path relatif atau absolut (path luar diizinkan pada mode trust).',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: "Folder relatif/absolut, default '.'." },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Baca isi file (txt/md/csv/pdf) di folder kerja atau path absolut (diizinkan pada mode trust). Gunakan sebelum mengedit.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relatif atau absolut.' },
            offset: { type: 'integer', description: 'Mulai baris ke berapa (1-based), opsional.' },
            limit: { type: 'integer', description: 'Berapa baris maksimal dari offset, opsional.' },
          },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Buat/timpa file di folder kerja atau path absolut (diizinkan pada mode trust). Pengguna akan diminta konfirmasi bila mode tanya aktif.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relatif atau absolut file yang dibuat/ditimpa.' },
            content: { type: 'string', description: 'Isi file lengkap.' },
          },
          required: ['path', 'content'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'edit_file',
        description: 'Ubah sebagian isi file yang sudah ada: ganti old_string dengan new_string. Pakai ini untuk perubahan kecil (jangan tulis ulang seluruh file).',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path file yang sudah ada.' },
            old_string: { type: 'string', description: 'Teks persis yang diganti (harus unik, sertakan konteks).' },
            new_string: { type: 'string', description: 'Teks pengganti.' },
            replace_all: { type: 'boolean', description: 'Ganti semua kemunculan (default false).' },
          },
          required: ['path', 'old_string', 'new_string'],
        },
      },
    },
  ];
}

function nearestReal(value: string): string {
  let cur = value;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(cur);
      return rest.length ? path.join(real, ...rest.reverse()) : real;
    } catch {
      const dir = path.dirname(cur);
      if (dir === cur) return value;
      rest.push(path.basename(cur));
      cur = dir;
    }
  }
}

export function resolveInside(p: unknown, cwd = process.cwd(), extras: string[] = []): string {
  const root = path.resolve(cwd);
  const target = path.resolve(root, String(p || '.'));
  const roots = [root, ...extras.map((e) => path.resolve(root, String(e)))];
  const norm = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const realTarget = norm(nearestReal(target));
  const allowed = roots.some((r) => {
    const realRoot = norm(nearestReal(r));
    return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
  });
  if (!allowed) {
    const err: OutsideError = new Error('Path di luar folder kerja ditolak. Gunakan /cd atau /add-dir.');
    err.outside = true;
    throw err;
  }
  return target;
}

// Path di luar izin: tanya pengguna (sekali) lewat callback, lalu izinkan untuk session.
export async function ensureAccess(rel: unknown, opts: FileToolOpts = {}): Promise<void> {
  try {
    resolveInside(rel, opts.cwd, opts.extras || []);
  } catch (err) {
    if (!(err as OutsideError).outside || typeof opts.onOutside !== 'function') throw err;
    const abs = path.resolve(opts.cwd || process.cwd(), String(rel || '.'));
    const ok = await opts.onOutside(abs);
    if (!ok) throw new Error('Akses ke path itu ditolak pengguna.');
    if (Array.isArray(opts.extras) && !opts.extras.includes(abs)) opts.extras.push(abs);
  }
}

const SECRET_NAMES = /^(\.env(\..+)?|\.envrc|\.npmrc|\.netrc|_netrc|\.pypirc|\.git-credentials|\.pgpass|id_rsa|id_ed25519|id_ecdsa|id_dsa|credentials\.json|.*\.(pem|key|p12|pfx))$/i;
const SECRET_DIRS = new Set(['.git', '.ssh', '.aws', '.gnupg', '.kube']);

function rootsOf(cwd?: string, extras?: string[]): string[] {
  const root = path.resolve(cwd || process.cwd());
  return [root, ...(extras || []).map((e) => path.resolve(root, String(e)))].map((r) => nearestReal(r));
}

function insideRoots(realPath: string, roots: string[]): boolean {
  const norm = (v: string) => (process.platform === 'win32' ? v.toLowerCase() : v);
  const t = norm(realPath);
  return roots.some((r) => {
    const rr = norm(r);
    return t === rr || t.startsWith(rr + path.sep);
  });
}

function realOrNull(p: string): string | null {
  try { return realpathSync(p); } catch { return null; }
}

function insideDir(target: string, dir: string): boolean {
  const norm = (v: string) => (process.platform === 'win32' ? v.toLowerCase() : v);
  const t = norm(path.resolve(target));
  const d = norm(path.resolve(dir));
  return t === d || t.startsWith(d + path.sep);
}

function sensitiveReasonOne(candidate: string): string | null {
  const base = path.basename(String(candidate || ''));
  if (SECRET_NAMES.test(base)) return 'File sensitif (kredensial) diblokir untuk keamanan.';
  const segs = path.resolve(String(candidate)).split(path.sep).map((s) => s.toLowerCase());
  if (segs.some((s) => SECRET_DIRS.has(s))) return 'Folder kredensial (.git/.ssh/.aws) diblokir untuk keamanan.';
  if (insideDir(candidate, HOME_DIR)) return 'Folder config Beot (berisi API key) diblokir untuk keamanan.';
  return null;
}

// File yang membawa kredensial tidak boleh dibaca/dicari lewat tool — termasuk lewat symlink.
export function sensitiveReason(target: string): string | null {
  const direct = sensitiveReasonOne(target);
  if (direct) return direct;
  const resolved = path.resolve(String(target || ''));
  const real = nearestReal(resolved);
  if (real !== resolved) return sensitiveReasonOne(real);
  return null;
}

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

export async function listDir(rel = '.', cwd = process.cwd(), extras: string[] = []): Promise<string> {
  const dir = resolveInside(rel, cwd, extras);
  const bad = sensitiveReason(dir);
  if (bad) throw new Error(bad);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const rows: Array<{ type: 'dir' | 'file'; name: string; bytes: number }> = [];
  for (const e of entries) {
    if (SKIP.has(e.name)) continue;
    if (e.isDirectory()) {
      rows.push({ type: 'dir', name: e.name, bytes: 0 });
    } else {
      let bytes = 0;
      try { bytes = (await fs.stat(path.join(dir, e.name))).size; } catch { /* abaikan */ }
      rows.push({ type: 'file', name: e.name, bytes });
    }
  }
  rows.sort((a, b) => Number(b.type === 'dir') - Number(a.type === 'dir') || a.name.localeCompare(b.name));
  const shown = rows.slice(0, 200);
  const lines = [`[DIR: ${path.relative(path.resolve(cwd), dir) || '.'}]`];
  if (!shown.length) lines.push('(kosong)');
  for (const r of shown) {
    lines.push(r.type === 'dir' ? `📁 ${r.name}/` : `📄 ${r.name} (${sizeLabel(r.bytes)})`);
  }
  if (rows.length > shown.length) lines.push(`… ${rows.length - shown.length} entri lagi`);
  return lines.join('\n');
}

export async function readFileTool(
  rel: unknown,
  cwd = process.cwd(),
  extras: string[] = [],
  opts: { offset?: unknown; limit?: unknown } = {},
): Promise<string> {
  const file = resolveInside(rel, cwd, extras);
  const bad = sensitiveReason(file);
  if (bad) throw new Error(bad);
  const offset = Math.max(1, Number(opts.offset) || 1);
  const limit = Number(opts.limit) || 0;
  const ext = path.extname(file).toLowerCase();
  if ((offset > 1 || limit > 0) && ext !== '.pdf' && ext !== '.docx') {
    const st = await fs.stat(file).catch(() => null);
    if (st && st.isFile() && st.size > MAX_BYTES) {
      const range = await readTextRange(file, { offset, limit, cwd });
      const totalLabel = range.totalLines != null ? ` dari ${range.totalLines}` : '';
      const header = `[FILE: ${range.nama} · baris ${range.start}–${range.end}${totalLabel}]`;
      return `${header}\n${range.text}${range.truncated ? '\n(isi dipotong)' : ''}`;
    }
  }
  const doc = await readDoc(file);
  let text = doc.text;
  let header = `[FILE: ${doc.nama}]`;
  if (offset > 1 || limit) {
    const all = text.split('\n');
    const slice = limit ? all.slice(offset - 1, offset - 1 + limit) : all.slice(offset - 1);
    const end = offset - 1 + slice.length;
    text = slice.join('\n');
    header = `[FILE: ${doc.nama} · baris ${offset}–${end} dari ${all.length}]`;
  }
  return `${header}\n${text}${doc.truncated ? '\n(isi dipotong)' : ''}`;
}

export async function writeFileTool(
  rel: unknown,
  content: unknown,
  { cwd = process.cwd(), confirmWrite, allowWrite = true, extras = [], onOutside }: FileToolOpts = {},
): Promise<ToolResult> {
  if (!allowWrite) throw new Error('Mode plan: menulis/mengubah file dinonaktifkan.');
  const name = String(rel || '').trim();
  if (!name) throw new Error('Path kosong.');
  await ensureAccess(name, { cwd, extras, onOutside });
  const text = String(content ?? '');
  if (text.length > MAX_WRITE_CHARS) throw new Error('Isi terlalu besar (>200.000 karakter).');
  const target = resolveInside(name, cwd, extras);
  const bad = sensitiveReason(target);
  if (bad) throw new Error(bad);
  const binaryTools: Record<string, string> = { '.pdf': 'export_pdf', '.xlsx': 'export_xlsx', '.docx': 'export_docx' };
  const binaryTool = binaryTools[path.extname(target).toLowerCase()];
  if (binaryTool) throw new Error(`File ${path.extname(target)} harus dibuat dengan ${binaryTool}, bukan write_file.`);
  const relParts = path.relative(path.resolve(cwd), target).split(path.sep);
  if (relParts.includes('.git') || relParts.includes('node_modules')) {
    throw new Error('Folder .git/node_modules tidak boleh ditulis.');
  }
  try {
    const st = await fs.stat(target);
    if (st.isDirectory()) throw new Error('Path itu folder.');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const shown = path.relative(path.resolve(cwd), target) || name;
  let old: string | null = null;
  try {
    old = await fs.readFile(target, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (old !== null && old === text) {
    return {
      content: `TIDAK BERUBAH: ${shown} sudah persis sama. JANGAN kirim ulang file ini — lanjutkan langkah lain atau selesaikan dengan teks.`,
      note: `skip ${shown}`,
    };
  }
  if (typeof confirmWrite === 'function') {
    const ok = await confirmWrite(shown, text, old);
    if (!ok) return { content: 'DIBATALKAN: pengguna menolak menulis file.', refused: true, note: `batal tulis ${shown}` };
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, text, 'utf8');
  const lines = text ? text.split('\n').length : 0;
  return { content: `OK: ${shown} ditulis (${lines} baris, ${text.length} karakter).`, note: `tulis ${shown}` };
}

// Pencarian gaya OpenCode/Claude: ripgrep accelerator + fallback walker JS.
async function walkFiles(dir: string, out: string[], max: number): Promise<void> {
  if (out.length >= max) return;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= max) return;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      await walkFiles(path.join(dir, e.name), out, max);
      continue;
    }
    if (e.isFile()) out.push(path.join(dir, e.name));
  }
}

function globToRegExp(glob: string): RegExp {
  let out = '';
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') { out += '(?:.*/)?'; i += 3; continue; }
        out += '.*';
        i += 2;
        continue;
      }
      out += '[^/]*';
      i += 1;
      continue;
    }
    if (c === '?') { out += '[^/]'; i += 1; continue; }
    if ('^$.+()[]{}|\\'.includes(c)) { out += `\\${c}`; i += 1; continue; }
    out += c;
    i += 1;
  }
  return new RegExp(`^${out}$`);
}

async function grepTool(args: Record<string, unknown>, opts: FileToolOpts): Promise<ToolResult> {
  const pattern = String(args.pattern || '');
  if (!pattern) throw new Error('pattern wajib diisi.');
  if (pattern.length > 300) throw new Error('Pola regex terlalu panjang (maks 300 karakter).');
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern)) {
    throw new Error('Pola terlalu kompleks (kuantifier bersarang) — sederhanakan regex-nya.');
  }
  let re: RegExp;
  try {
    re = new RegExp(pattern, args.ignore_case ? 'i' : '');
  } catch {
    throw new Error('Regex tidak valid.');
  }
  const limit = Math.min(200, Number(args.limit) || 50);
  const root = resolveInside(args.path || '.', opts.cwd, opts.extras || []);
  const badRoot = sensitiveReason(root);
  if (badRoot) return { content: '(tidak ada yang cocok)', note: 'grep 0 cocok' };

  const roots = rootsOf(opts.cwd, opts.extras);
  const baseCwd = opts.cwd || process.cwd();

  // Jalur cepat: ripgrep (rg) bila tersedia; tetap verifikasi realpath + sensitiveReason.
  const fast = await rgGrep({
    pattern,
    root,
    ignoreCase: Boolean(args.ignore_case),
    maxMatches: limit + 50,
  });
  if (fast) {
    const out: string[] = [];
    let total = 0;
    const safeFiles = new Set<string>();
    for (const m of fast.matches) {
      const real = realOrNull(m.file);
      if (!real || !insideRoots(real, roots) || sensitiveReason(real)) continue;
      safeFiles.add(real);
      total += 1;
      if (out.length < limit) {
        const rel = path.relative(baseCwd, m.file).split(path.sep).join('/');
        out.push(`${rel}:${m.lineNumber}: ${m.lineText.trim().slice(0, 200)}`);
      }
    }
    const body = out.length ? out.join('\n') : '(tidak ada yang cocok)';
    const extra = total > out.length || fast.capped ? `\n… ${Math.max(1, total - out.length)}+ cocok lain tidak ditampilkan` : '';
    return {
      content: body + extra,
      note: `grep ${total} cocok${safeFiles.size > 1 ? ` di ${safeFiles.size} file` : ''} (rg)`,
    };
  }

  // Fallback walker JS bila rg tidak terpasang atau regex khusus JS.
  const st = await fs.stat(root).catch(() => null);
  const files: string[] = [];
  if (st?.isDirectory()) await walkFiles(root, files, 4000);
  else if (st) files.push(root);
  const safe = files.filter((f) => !sensitiveReason(f));
  const out: string[] = [];
  let total = 0;
  let scanned = 0;
  for (const f of safe) {
    if (out.length >= limit) break;
    scanned += 1;
    if (scanned % 25 === 0) await new Promise((r) => setImmediate(r));
    const real = realOrNull(f);
    if (!real || !insideRoots(real, roots) || sensitiveReason(real)) continue;
    let txt: string;
    try { txt = await fs.readFile(real, 'utf8'); } catch { continue; }
    if (txt.length > 1_000_000) txt = txt.slice(0, 1_000_000);
    if (txt.includes('\0')) continue;
    const rel = path.relative(baseCwd, f).split(path.sep).join('/');
    const lines = txt.split('\n');
    for (let n = 0; n < lines.length; n++) {
      if (lines[n].length > 4000) continue;
      if (re.test(lines[n])) {
        total += 1;
        if (out.length < limit) out.push(`${rel}:${n + 1}: ${lines[n].trim().slice(0, 200)}`);
      }
    }
  }
  const body = out.length ? out.join('\n') : '(tidak ada yang cocok)';
  const more = total > out.length ? `\n… ${total - out.length} cocok lain tidak ditampilkan` : '';
  return { content: body + more, note: `grep ${total} cocok${safe.length > 1 ? ` di ${safe.length} file` : ''}` };
}

async function globTool(args: Record<string, unknown>, opts: FileToolOpts): Promise<ToolResult> {
  const pattern = String(args.pattern || '');
  if (!pattern) throw new Error('pattern wajib diisi.');
  let re: RegExp;
  try {
    re = globToRegExp(pattern);
  } catch {
    throw new Error('Pola glob tidak valid.');
  }
  const limit = Math.min(500, Number(args.limit) || 100);
  const root = resolveInside(args.path || '.', opts.cwd, opts.extras || []);
  const st = await fs.stat(root).catch(() => null);
  const roots = rootsOf(opts.cwd, opts.extras);

  // Jalur cepat: rg --files bila tersedia dan target berupa folder.
  if (st?.isDirectory()) {
    const fast = await rgGlob({ pattern, root, maxFiles: limit + 50 });
    if (fast) {
      const hits: string[] = [];
      for (const f of fast) {
        if (hits.length >= limit) break;
        const real = realOrNull(f);
        if (!real || !insideRoots(real, roots) || sensitiveReason(real)) continue;
        const rel = path.relative(root, f).split(path.sep).join('/');
        if (re.test(rel)) hits.push(rel);
      }
      const body = hits.length ? hits.join('\n') : '(tidak ada file yang cocok)';
      const more = hits.length >= limit ? `\n… lebih banyak tidak ditampilkan (limit ${limit})` : '';
      return { content: body + more, note: `glob ${hits.length} file (rg)` };
    }
  }

  const files: string[] = [];
  if (st?.isDirectory()) await walkFiles(root, files, 4000);
  else if (st) files.push(root);
  const hits: string[] = [];
  for (const f of files) {
    if (hits.length >= limit) break;
    const real = realOrNull(f);
    if (!real || !insideRoots(real, roots) || sensitiveReason(real)) continue;
    const rel = path.relative(root, f).split(path.sep).join('/');
    if (re.test(rel)) hits.push(rel);
  }
  const body = hits.length ? hits.join('\n') : '(tidak ada file yang cocok)';
  const more = hits.length >= limit ? `\n… lebih banyak tidak ditampilkan (limit ${limit})` : '';
  return { content: body + more, note: `glob ${hits.length} file` };
}

export function buildSearchTools(): ToolDefinition[] {
  return [
    {
      type: 'function',
      function: {
        name: 'grep_file',
        description: 'Cari pola regex di isi file (folder kerja/folder izin). Hasil: path:baris: teks. Pakai ini dulu sebelum membaca banyak file.',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Regex, mis. "function\\s+\\w+".' },
            path: { type: 'string', description: 'Folder relatif/absolut, default "."' },
            ignore_case: { type: 'boolean', description: 'Abai besar-kecil huruf (default false).' },
            limit: { type: 'integer', description: 'Maks hasil (default 50).' },
          },
          required: ['pattern'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'glob_file',
        description: 'Cari file berdasarkan pola nama, mis. **/*.py, src/**/*.ts, *.md. Hasil: path relatif.',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Pola glob.' },
            path: { type: 'string', description: 'Folder relatif/absolut, default "."' },
            limit: { type: 'integer', description: 'Maks hasil (default 100).' },
          },
          required: ['pattern'],
        },
      },
    },
  ];
}

export async function editFileTool(
  rel: unknown,
  { old_string, new_string, replace_all = false }: { old_string?: unknown; new_string?: unknown; replace_all?: boolean } = {},
  opts: FileToolOpts = {},
): Promise<ToolResult> {
  await ensureAccess(rel, opts);
  const file = resolveInside(rel, opts.cwd, opts.extras || []);
  const bad = sensitiveReason(file);
  if (bad) throw new Error(bad);
  let old: string;
  try {
    old = await fs.readFile(file, 'utf8');
  } catch {
    throw new Error(`File tidak ditemukan: ${String(rel)}. Untuk file baru pakai write_file.`);
  }
  const needle = String(old_string ?? '');
  const nextText = String(new_string ?? '');
  if (!needle) throw new Error('old_string wajib diisi.');
  const count = old.split(needle).length - 1;
  if (!count) throw new Error('old_string tidak ditemukan (cek spasi/indentasi).');
  if (count > 1 && !replace_all) {
    throw new Error(`old_string muncul ${count}× — sertakan konteks lebih atau pakai replace_all.`);
  }
  // Pakai fungsi replacer supaya pola khusus seperti $& / $$ / $' di kode tidak ditafsirkan.
  const next = replace_all ? old.split(needle).join(nextText) : old.replace(needle, () => nextText);
  if (next === old) return { content: 'TIDAK BERUBAH: teks pengganti sama dengan aslinya.', note: `skip ${String(rel)}` };
  return writeFileTool(rel, next, opts);
}

export async function runFileTool(name: string, rawArgs: string, opts: FileToolOpts = {}): Promise<ToolResult> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(rawArgs || '{}') as Record<string, unknown>;
  } catch {
    return { error: 'Argumen tool bukan JSON valid.' };
  }
  try {
    if (name === 'list_dir') {
      await ensureAccess(args.path || '.', opts);
      return { content: await listDir(String(args.path || '.'), opts.cwd, opts.extras || []) };
    }
    if (name === 'read_file') {
      await ensureAccess(args.path, opts);
      const content = await readFileTool(args.path, opts.cwd, opts.extras || [], {
        offset: args.offset,
        limit: args.limit,
      });
      const baris = Math.max(0, content.split('\n').length - 1);
      return { content, note: `baca ${String(args.path)} (${baris} baris)` };
    }
    if (name === 'grep_file') {
      await ensureAccess(args.path || '.', opts);
      return await grepTool(args, opts);
    }
    if (name === 'glob_file') {
      await ensureAccess(args.path || '.', opts);
      return await globTool(args, opts);
    }
    if (name === 'write_file') return await writeFileTool(args.path, args.content, opts);
    if (name === 'edit_file') {
      return await editFileTool(
        args.path,
        {
          old_string: args.old_string,
          new_string: args.new_string,
          replace_all: Boolean(args.replace_all),
        },
        opts,
      );
    }
    return { error: `Tool "${name}" tidak dikenal.` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
