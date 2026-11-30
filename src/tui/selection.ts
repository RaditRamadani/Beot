// Seleksi teks mouse SGR, salin otomatis via OSC 52 + clipboard OS, dan toggle thought.
import { writeClipboardText } from '../lib/clipboard.js';
import { ANSI, visualWidth } from './ansi.js';
import { state, type SelectionPoint, type SelectionState } from './state.js';

export function selectionRange(): SelectionState | null {
  const sel = state.sel;
  if (!sel) return null;
  const before = sel.a.line < sel.b.line || (sel.a.line === sel.b.line && sel.a.col <= sel.b.col);
  return before ? { a: sel.a, b: sel.b } : { a: sel.b, b: sel.a };
}

function sliceCols(text: string, from: number, to: number): string {
  let out = '';
  let col = 0;
  for (const ch of text) {
    const w = visualWidth(ch);
    if (col >= to) break;
    if (col + w > from) out += ch;
    col += w;
  }
  return out;
}

export function selectionText(wrappedLines: string[]): string {
  const range = selectionRange();
  if (!range) return '';
  const lines = wrappedLines.map((l) => l.replace(ANSI, ''));
  const out: string[] = [];
  for (let i = range.a.line; i <= range.b.line; i++) {
    const text = lines[i] ?? '';
    const from = i === range.a.line ? range.a.col : 0;
    const to = i === range.b.line ? range.b.col : Number.MAX_SAFE_INTEGER;
    out.push(sliceCols(text, from, to).replace(/\s+$/, ''));
  }
  return out.join('\n');
}

export function copySelection(text: string): void {
  process.stdout.write(`\x1b]52;c;${Buffer.from(text, 'utf8').toString('base64')}\x07`);
  writeClipboardText(text).catch(() => {});
}

// Sorot seleksi dengan reverse video tanpa menghapus warna asli.
export function markSelection(line: string, from: number, to: number): string {
  let out = '';
  let col = 0;
  let open = false;
  let last = 0;
  const push = (text: string) => {
    for (const ch of text) {
      const w = visualWidth(ch);
      if (!open && col + w > from && col < to) { out += '\x1b[7m'; open = true; }
      out += ch;
      col += w;
      if (open && col >= to) { out += '\x1b[27m'; open = false; }
    }
  };
  const re = /\x1b\[[0-9;]*m/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    push(line.slice(last, m.index));
    out += m[0];
    last = m.index + m[0].length;
  }
  push(line.slice(last));
  if (open) out += '\x1b[27m';
  return out;
}

function mousePoint(x: number, y: number): SelectionPoint | null {
  const row = y - 1;
  if (row < 0 || row >= (state.chatH || 0)) return null;
  return {
    line: (state.chatStart || 0) + row,
    col: Math.max(0, Math.min(state.wrapWidth || 1, x - 1)),
  };
}

export function handleMouseSeq(
  seq: string,
  hooks: { scrollBy: (n: number) => void; renderNow: () => void; getTranscript: (w: number) => string[] },
): void {
  if (state.popup || state.info) return;
  const m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(seq);
  if (!m) return;
  const button = Number(m[1]) & ~(4 | 8 | 16);
  const x = Number(m[2]);
  const y = Number(m[3]);
  const released = m[4] === 'm';
  if (button === 64) { hooks.scrollBy(3); return; }
  if (button === 65) { hooks.scrollBy(-3); return; }
  if (released) {
    if (button === 0 || button === 32) {
      if (!state.mouseDrag) return;
      state.mouseDrag = false;
      const range = selectionRange();
      if (!range || (range.a.line === range.b.line && range.a.col === range.b.col)) {
        state.sel = null;
        if (range) {
          const id = state.thoughtRows.get(range.a.line);
          if (id != null) {
            if (state.expanded.has(id)) state.expanded.delete(id);
            else state.expanded.add(id);
            hooks.renderNow();
            return;
          }
        }
        hooks.renderNow();
        return;
      }
      const text = selectionText(hooks.getTranscript(state.wrapWidth || 80));
      if (text.trim()) copySelection(text);
      hooks.renderNow();
    }
    return;
  }
  if (button === 0) {
    const pos = mousePoint(x, y);
    state.sel = pos ? { a: pos, b: pos } : null;
    state.mouseDrag = Boolean(pos);
    hooks.renderNow();
    return;
  }
  if (button === 32) {
    if (!state.mouseDrag) return;
    const pos = mousePoint(x, y);
    if (!pos || !state.sel) return;
    state.sel.b = pos;
    hooks.renderNow();
  }
}
