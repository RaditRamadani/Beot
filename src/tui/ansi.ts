// Utilitas ANSI & perhitungan lebar visual karakter (termasuk CJK/emoji/ZWJ).
import type { StatusBar } from '../types.js';

export const ANSI = /\x1b\[[0-9;]*m/g;
export const ESC_SEQ = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][\s\S]*?\x1b\\|[@-_])/g;
export const RESET = '\x1b[0m';

export function stripEsc(s: unknown): string {
  // ESC, CSI, OSC, DCS/PM/APC + sisa kontrol C1 (0x7F–0x9F) yang juga bisa jadi escape.
  return String(s ?? '').replace(ESC_SEQ, '').replace(/[\x7f-\x9f]/g, '');
}

export function charWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp === 0x200d) return 0;
  if (cp >= 0x0300 && cp <= 0x036f) return 0;
  if (cp >= 0x200b && cp <= 0x200f) return 0;
  if (cp >= 0x20d0 && cp <= 0x20ff) return 0;
  if (cp >= 0xfe00 && cp <= 0xfe0f) return 1;
  if (cp >= 0x1f000 && cp <= 0x1faff) return 2;
  if (cp >= 0x2b00 && cp <= 0x2bff) return 2;
  if (cp >= 0x2600 && cp <= 0x27bf) return 2;
  if (cp >= 0x231a && cp <= 0x231b) return 2;
  if (cp >= 0x23e9 && cp <= 0x23f3) return 2;
  if (cp >= 0x25aa && cp <= 0x25ab) return 2;
  if (cp >= 0x25fd && cp <= 0x25fe) return 2;
  const wide = (cp >= 0x1100 && cp <= 0x115f)
    || (cp >= 0x2e80 && cp <= 0xa4cf)
    || (cp >= 0xac00 && cp <= 0xd7a3)
    || (cp >= 0xf900 && cp <= 0xfaff)
    || (cp >= 0xfe30 && cp <= 0xfe6f)
    || (cp >= 0xff00 && cp <= 0xff60)
    || (cp >= 0xffe0 && cp <= 0xffe6);
  return wide ? 2 : 1;
}

export function visualWidth(text: string): number {
  let width = 0;
  for (const ch of String(text).replace(ANSI, '')) width += charWidth(ch);
  return width;
}

export function cutAnsi(text: string, max: number): string {
  let out = '';
  let width = 0;
  for (let i = 0; i < text.length;) {
    if (text[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*m/.exec(text.slice(i));
      if (m) { out += m[0]; i += m[0].length; continue; }
    }
    const ch = String.fromCodePoint(text.codePointAt(i) ?? 0);
    const w = charWidth(ch);
    if (width + w > max) break;
    out += ch;
    width += w;
    i += ch.length;
  }
  return out;
}

export function wrapAnsi(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  let lineWidth = 0;
  let active = '';

  for (let i = 0; i < text.length;) {
    if (text[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*m/.exec(text.slice(i));
      if (m) {
        const seq = m[0];
        line += seq;
        if (seq === RESET || seq === '\x1b[0m') active = '';
        else active = seq;
        i += seq.length;
        continue;
      }
    }
    const ch = String.fromCodePoint(text.codePointAt(i) ?? 0);
    const w = charWidth(ch);
    if (lineWidth > 0 && lineWidth + w > width) {
      lines.push(`${line}${RESET}`);
      line = active + ch;
      lineWidth = w;
    } else {
      line += ch;
      lineWidth += w;
    }
    i += ch.length;
  }
  lines.push(`${line}${RESET}`);
  return lines;
}

export function plain(text: string): string {
  return String(text).replace(ANSI, '');
}

export function wrapPlain(text: string, max: number): string[] {
  const words = String(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (visualWidth(cur) + 1 + visualWidth(w) <= max) cur += ` ${w}`;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

// Bungkus teks bubble per kata; kata yang lebih panjang dari lebar dipotong paksa.
export function wrapBubble(text: string, width: number): string[] {
  const out: string[] = [];
  for (const ln of wrapPlain(text, width)) {
    if (visualWidth(ln) <= width) { out.push(ln); continue; }
    let rest = ln;
    while (visualWidth(rest) > width) {
      const head = cutAnsi(rest, width);
      if (!head) {
        const ch = String.fromCodePoint(rest.codePointAt(0) ?? 0);
        out.push(ch);
        rest = rest.slice(ch.length);
        continue;
      }
      out.push(head);
      rest = rest.slice(head.length);
    }
    if (rest) out.push(rest);
  }
  return out.length ? out : [''];
}

export function fitLine(line: string, width: number): string {
  const cut = cutAnsi(line, width);
  return `${cut}${RESET}${' '.repeat(Math.max(0, width - visualWidth(cut)))}`;
}

export function statusText(status: Partial<StatusBar> | null | undefined, width: number): string {
  const right = status?.right || '';
  const maxLeft = Math.max(0, width - visualWidth(right) - 1);
  let left = status?.left || '';
  if (visualWidth(left) > maxLeft) left = maxLeft > 1 ? `${cutAnsi(left, maxLeft - 1)}…` : '';
  const space = Math.max(0, width - 1 - visualWidth(left) - visualWidth(right));
  return ` ${left}${' '.repeat(space)}${right}`;
}
