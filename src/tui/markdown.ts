// Renderer markdown ringan: blok kode bernomor, tabel berbingkai, dan baris buku besar.
import { c } from '../ui/theme.js';
import { highlight } from '../lib/highlight.js';
import { stripEsc, visualWidth, cutAnsi, wrapPlain } from './ansi.js';

// Baris kode: nomor baris + gutter, syntax highlight; baris diff +/- diberi tanda berwarna.
export function codeLine(text: string, n: number | string, lang: string): string {
  const num = c.dim(String(n).padStart(4));
  const bar = c.dim('│');
  if (text.startsWith('+') || text.startsWith('-')) {
    const sign = text[0];
    return `${num} ${bar} ${sign === '+' ? c.mint('+') : c.maroon('-')}${stripEsc(text.slice(1))}`;
  }
  return `${num} ${bar} ${highlight(text, lang)}`;
}

// Markdown ringan: bold, inline code, bullet, heading. Bukan parser penuh.
export function mdLine(line: string): string {
  let s = line;
  if (!s) return s;
  s = s.replace(/`([^`]+)`/g, (_, m: string) => c.gold(m));
  s = s.replace(/\*\*([^*]+)\*\*/g, (_, m: string) => c.bold(m));
  s = s.replace(/^(\s*)[-*]\s+/, (_, sp: string) => `${sp}${c.peach('•')} `);
  s = s.replace(/^(#{1,6})\s+(.+)$/, (_, _h: string, t: string) => c.bold(t));
  return s;
}

export const isTableRow = (line: string): boolean => /^\s*\|/.test(stripEsc(String(line)));

export const isTableSep = (line: string): boolean => {
  const s = stripEsc(String(line)).trim();
  return s.includes('-') && /^\|?[\s:|-]+\|?$/.test(s);
};

function tableCells(line: string): Array<{ t: string; b: boolean }> {
  let s = stripEsc(String(line)).trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((x) => ({
    t: x.replace(/\\\|/g, '|').replace(/\*\*/g, '').replace(/\*/g, '').replace(/`/g, '').trim(),
    b: /\*\*/.test(x),
  }));
}

// Kolom angka (396, 1.2 s, 5/5, 360.000) rata kanan; teks tetap rata kiri.
const NUM_CELL = /^[≈~]?[-+]?[\d.,]+(\/[\d.,]+)?( s| ms|min)?[º%]?$/;

export function tableLines(block: string[], width: number): string[] {
  const hasHead = block.some(isTableSep);
  const rows = block.filter((l) => !isTableSep(l)).map(tableCells);
  if (!rows.length) return [];
  const cols = Math.max(...rows.map((r) => r.length));
  for (const r of rows) while (r.length < cols) r.push({ t: '', b: false });
  const startData = hasHead ? 1 : 0;
  const aligns: Array<'l' | 'r'> = [];
  for (let i = 0; i < cols; i++) {
    const data = rows.slice(startData).map((r) => r[i]?.t).filter(Boolean);
    aligns.push(data.length > 0 && data.every((x) => NUM_CELL.test(x)) ? 'r' : 'l');
  }
  const cellW = Array<number>(cols).fill(0);
  for (const r of rows) r.forEach((cell, i) => { cellW[i] = Math.max(cellW[i], visualWidth(cell.t)); });
  const overhead = 3 * cols + 1;
  const total = () => cellW.reduce((a, b) => a + b, 0) + overhead;
  while (total() > width && Math.max(...cellW) > 6) {
    const i = cellW.indexOf(Math.max(...cellW));
    cellW[i] -= 1;
  }
  const pad = (text: string, w: number, align: 'l' | 'r') => (align === 'r'
    ? ' '.repeat(Math.max(0, w - visualWidth(text))) + text
    : text + ' '.repeat(Math.max(0, w - visualWidth(text))));
  const wrapCell = (text: string, max: number): string[] => wrapPlain(text, max).flatMap((line) => {
    if (visualWidth(line) <= max) return [line];
    const parts: string[] = [];
    let rest = line;
    while (visualWidth(rest) > max) {
      const head = cutAnsi(rest, max);
      if (!head) {
        const ch = String.fromCodePoint(rest.codePointAt(0) ?? 0);
        parts.push(ch);
        rest = rest.slice(ch.length);
        continue;
      }
      parts.push(head);
      rest = rest.slice(head.length);
    }
    if (rest) parts.push(rest);
    return parts;
  });
  const rule = (left: string, mid: string, right: string) => `${left}${cellW.map((w) => '─'.repeat(w + 2)).join(mid)}${right}`;
  const out = [rule('╭', '┬', '╮')];
  rows.forEach((row, r) => {
    const header = hasHead && r === 0;
    const wrapped = row.map((cell, i) => wrapCell(cell.t, cellW[i]).map((x) => ({ x, b: cell.b, a: aligns[i] })));
    const h = Math.max(...wrapped.map((w) => w.length));
    for (let k = 0; k < h; k++) {
      const parts = wrapped.map((w, i) => {
        const t = pad(w[k]?.x || '', cellW[i], w[0]?.a || 'l');
        return header || w[k]?.b ? c.bold(t) : t;
      });
      out.push(`│ ${parts.join(' │ ')} │`);
    }
    if (r < rows.length - 1) out.push(rule('├', '┼', '┤'));
  });
  out.push(rule('╰', '┴', '╯'));
  return out;
}

// Baris buku besar: label kiri, titik-titik, ukuran rata kanan.
export function ledgerLine(left: string, right = '', width = 0): string {
  const w = Math.max(28, width || (process.stdout.columns || 80) - 2);
  const r = String(right ?? '');
  const rw = visualWidth(r);
  const maxLeft = Math.max(8, w - 2 - (r ? rw + 4 : 0));
  const l = cutAnsi(String(left ?? ''), maxLeft);
  if (!r) return `  ${l}`;
  const avail = w - 2 - visualWidth(l) - rw;
  if (avail < 4) return `  ${l} ${r}`;
  return `  ${l} ${c.dim('·'.repeat(avail - 2))} ${r}`;
}
