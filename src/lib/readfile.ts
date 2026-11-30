import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { DocInfo } from '../types.js';

export const MAX_BYTES = 50 * 1024;
export const MAX_CHARS = 50_000;
const MAX_PDF_BYTES = 30 * 1024 * 1024;

export interface TextRangeResult {
  nama: string;
  path: string;
  text: string;
  start: number;
  end: number;
  totalLines: number | null;
  truncated: boolean;
  bytes: number;
}

// Baca rentang baris (1-based) secara streaming agar file teks >50 kB tetap bisa dibaca per-bagian.
export async function readTextRange(
  inputPath: string,
  { offset = 1, limit = 0, cwd = process.cwd() }: { offset?: number; limit?: number; cwd?: string } = {},
): Promise<TextRangeResult> {
  const filePath = path.resolve(cwd, inputPath);
  if (!fs.existsSync(filePath)) throw new Error(`File tidak ditemukan: ${filePath}`);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error(`Bukan file: ${filePath}`);

  const start = Math.max(1, Number(offset) || 1);
  const maxLines = Math.max(0, Number(limit) || 0);
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  const picked: string[] = [];
  let lineNo = 0;
  let chars = 0;
  let truncated = false;
  let stoppedEarly = false;

  try {
    for await (const line of rl) {
      lineNo += 1;
      if (lineNo < start) continue;
      if (maxLines && picked.length >= maxLines) {
        if (stat.size > 2 * 1024 * 1024) { stoppedEarly = true; break; }
        continue;
      }
      const nextLen = chars + line.length + (picked.length ? 1 : 0);
      if (nextLen > MAX_CHARS) {
        const room = MAX_CHARS - chars - (picked.length ? 1 : 0);
        if (room > 0) picked.push(line.slice(0, room));
        truncated = true;
        if (stat.size > 2 * 1024 * 1024) { stoppedEarly = true; break; }
        if (!maxLines) break;
        continue;
      }
      picked.push(line);
      chars = nextLen;
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  return {
    nama: path.basename(filePath),
    path: filePath,
    text: picked.join('\n'),
    start,
    end: picked.length ? start + picked.length - 1 : start - 1,
    totalLines: stoppedEarly ? null : lineNo,
    truncated,
    bytes: stat.size,
  };
}

// Jalur PDF memakai pdf-parse (async): pemanggil wajib await bila input bisa berupa PDF.
export function readDoc(inputPath: string, cwd = process.cwd()): DocInfo | Promise<DocInfo> {
  const filePath = path.resolve(cwd, inputPath);

  if (!fs.existsSync(filePath)) {
    throw new Error(`File tidak ditemukan: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`Bukan file: ${filePath}`);
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.docx') {
    throw new Error('File .docx belum didukung v0.1. Simpan dulu sebagai .txt/.md atau export ke PDF.');
  }

  if (ext === '.pdf') {
    if (stat.size > MAX_PDF_BYTES) {
      throw new Error(`PDF terlalu besar (${(stat.size / 1024 / 1024).toFixed(0)} MB). Maks 30 MB — pecah atau export ulang.`);
    }
    return readPdf(filePath, stat.size);
  }

  // Baca hanya sampai batas, jangan muat seluruh file raksasa ke memori.
  const len = Math.min(stat.size, MAX_BYTES + 4);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(filePath, 'r');
  let read = 0;
  try {
    read = fs.readSync(fd, buf, 0, len, 0);
  } finally {
    fs.closeSync(fd);
  }
  const raw = buf.subarray(0, read);
  const truncatedByBytes = stat.size > MAX_BYTES;
  let text = raw.subarray(0, MAX_BYTES).toString('utf8');
  let truncated = truncatedByBytes;
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
    truncated = true;
  }
  return {
    nama: path.basename(filePath),
    path: filePath,
    text,
    truncated,
    bytes: stat.size,
    kind: ext.slice(1) || 'text',
  };
}

async function readPdf(filePath: string, bytes: number): Promise<DocInfo> {
  let pdfParse: (buf: Uint8Array) => Promise<{ text?: string }>;
  try {
    const mod = (await import('pdf-parse' as string)) as { default?: typeof pdfParse } & { (buf: Uint8Array): Promise<{ text?: string }> };
    pdfParse = mod.default || mod;
  } catch {
    throw new Error("pdf-parse belum terpasang. Jalankan 'npm install' di folder proyek.");
  }
  const raw = fs.readFileSync(filePath);
  // pdf.js lama memakai .buffer dan mengabaikan byteOffset: beri buffer utuh sendiri.
  const exclusive = raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength;
  const buffer = exclusive ? new Uint8Array(raw.buffer) : new Uint8Array(raw);
  const data = await pdfParse(buffer);
  let text = (data.text || '').trim();
  if (text.length < 20) {
    throw new Error('PDF ini sepertinya hasil scan/foto (tidak ada teks). Butuh OCR — belum didukung v0.1.');
  }
  let truncated = false;
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
    truncated = true;
  }
  return {
    nama: path.basename(filePath),
    path: filePath,
    text,
    truncated,
    bytes,
    kind: 'pdf',
  };
}
