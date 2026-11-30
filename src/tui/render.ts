// Layout & rendering layar penuh: transkrip, composer, palette, popup, splash, dan paint.
import { c, raw } from '../ui/theme.js';
import { logoRows } from '../ui/logo.js';
import { VERSION } from '../lib/version.js';
import type { InfoRow, SelectItem } from '../types.js';
import {
  stripEsc, visualWidth, cutAnsi, wrapAnsi, plain, wrapPlain, wrapBubble, fitLine, statusText,
} from './ansi.js';
import { codeLine, isTableRow, tableLines } from './markdown.js';
import { state, tty, MAX_POPUP, SPIN, THINK_MARK } from './state.js';
import { selectionRange, markSelection } from './selection.js';

// Pesan user di transkrip: blok latar gelap selebar layar (tanpa bar kiri).
export function userBlockLines(text: string, width: number): string[] {
  const body = stripEsc(String(text).replace(/\r/g, ''));
  const contentW = Math.max(8, width - 4);
  const bg = raw('userBlock') || '48;5;236';
  const out: string[] = [];
  const paintRow = (s: string) => {
    const pad = ' '.repeat(Math.max(0, width - 2 - visualWidth(s)));
    return `\x1b[${bg}m  ${s}${pad}\x1b[0m`;
  };
  for (const para of body.split('\n')) {
    for (const ln of wrapBubble(para, contentW)) out.push(paintRow(ln));
  }
  if (!out.length) out.push(paintRow(''));
  return out;
}

// Panel popup: blok gelap dengan band judul, tanpa bingkai luar (isi rata).
export function panelLines({
  title = null, body, foot, width, maxW = 64,
}: {
  title?: string | null;
  body: InfoRow[];
  foot?: string;
  width: number;
  maxW?: number;
}): { lines: string[]; left: number; contentW: number; padX: number } {
  const boxW = Math.max(30, Math.min(maxW, width - 4));
  const padX = 4;
  const contentW = Math.max(12, boxW - padX * 2);
  const left = Math.max(0, Math.floor((width - boxW) / 2));
  const bgCode = raw('popupBg');
  const bgStart = bgCode ? `\x1b[${bgCode}m` : '';
  const paintBg = (s: string) => (bgStart
    ? `${bgStart}${s.replace(/\x1b\[0m/g, `\x1b[0m${bgStart}`)}\x1b[0m`
    : s);
  const full = (text: string, style?: ((s: string) => string) | null) => {
    const clipped = cutAnsi(text, contentW);
    const inner = clipped + ' '.repeat(Math.max(0, contentW - visualWidth(clipped)));
    const line = `${' '.repeat(padX)}${inner}${' '.repeat(padX)}`;
    return paintBg(style ? style(line) : line);
  };
  const rowText = (item: InfoRow) => {
    let text = item.text || '';
    const right = item.right || '';
    if (right) {
      const room = contentW - visualWidth(text) - 1;
      const clippedRight = room > 0 ? cutAnsi(right, room) : '';
      const gap = Math.max(1, contentW - visualWidth(text) - visualWidth(clippedRight));
      text = `${text}${' '.repeat(gap)}${clippedRight}`;
    }
    return full(text, item.style);
  };

  const esc = c.dim('esc');
  const titleText = title ? c.bold(title) : '';
  const gap = Math.max(1, contentW - visualWidth(titleText) - visualWidth(esc));
  const lines = [full(''), full(`${titleText}${' '.repeat(gap)}${esc}`, c.selected), full('')];
  for (const item of body) lines.push(rowText(item));
  if (foot) {
    lines.push(full(''));
    lines.push(full(foot, c.dim));
  }
  lines.push(full(''));
  return { lines: lines.map((ln) => `${' '.repeat(left)}${ln}`), left, contentW, padX };
}

function itemText(item: SelectItem, selected: boolean, picked: boolean, multi: boolean): InfoRow {
  const name = stripEsc(item.label ?? `${item.cmd ?? ''}${item.hint ? ` ${item.hint}` : ''}`);
  const desc = stripEsc(item.desc || '');
  const mark = multi && picked ? `${c.gold('✓')} ` : '';
  if (selected) return { text: `▸ ${mark}${name}`, right: desc || '', style: c.selected };
  const dot = item.cur ? `${c.gold('●')} ` : '  ';
  return { text: `${dot}${mark}${c.peach(name)}`, right: desc ? c.dim(desc) : '' };
}

export function transcriptLines(width: number): string[] {
  const out: string[] = [];
  state.thoughtRows = new Map();
  for (let i = 0; i < state.lines.length; i++) {
    const line = state.lines[i];
    const mark = THINK_MARK.exec(line);
    if (mark) {
      const id = Number(mark[1]);
      const shownHead = line.replace(THINK_MARK, '');
      for (const w of wrapAnsi(shownHead, width)) {
        state.thoughtRows.set(out.length, id);
        out.push(w);
      }
      if (state.expanded.has(id)) {
        const body = (state.thoughts.get(id) || '').split('\n').filter((ch) => ch.trim());
        if (body.length) out.push('');
        for (const ch of body) {
          for (const w of wrapAnsi(`  ${c.dim(ch)}`, width)) out.push(w);
        }
      }
      continue;
    }
    if (isTableRow(line) && isTableRow(state.lines[i + 1] || '')) {
      let j = i;
      while (j < state.lines.length && isTableRow(state.lines[j])) j++;
      for (const w of tableLines(state.lines.slice(i, j), width)) out.push(w);
      i = j - 1;
      continue;
    }
    for (const w of wrapAnsi(line, width)) out.push(w);
  }
  const secs = state.spin.active
    ? Math.max(0, Math.floor((Date.now() - state.spin.started) / 1000))
    : 0;
  const spinColor = secs >= 15 ? c.maroon : secs >= 5 ? c.gold : c.lav;
  const spinLabel = state.spin.custom || state.spin.text;
  const spinSuffix = state.spin.active
    ? `${spinColor(SPIN[state.spin.frame])} ${c.dim(`${spinLabel}… ${secs}s`)}`
    : '';
  const liveText = /^\s*```/.test(state.live) ? '' : state.live;
  const liveRaw = state.code && liveText
    ? codeLine(liveText, state.code.n + 1, state.code.lang)
    : liveText;
  if (liveRaw || spinSuffix) for (const w of wrapAnsi(`${liveRaw}${spinSuffix}`, width)) out.push(w);
  return out;
}

function statusLines(width: number): string[] {
  const status = state.status();
  return [statusText({ left: status.left || '', right: status.right || '' }, width)];
}

// Panel tugas: maksimal 2 baris supaya composer tetap ringkas.
function todoLines(width: number): string[] {
  const list = state.todos || [];
  if (!list.length) return [];
  const done = list.filter((t) => t.status === 'completed').length;
  const cur = list.find((t) => t.status === 'in_progress') || list.find((t) => t.status === 'pending');
  const head = ` ${c.gold('tugas')} ${c.dim(`${done}/${list.length}`)}`
    + (cur ? `  ${c.lav('◐')} ${c.dim(stripEsc(cur.content))}` : '');
  const items = list.filter((t) => t !== cur).slice(0, 4).map((t) => {
    const mark = t.status === 'completed' ? c.mint('☑') : t.status === 'in_progress' ? c.gold('◐') : c.dim('☐');
    const text = stripEsc(t.content);
    return `${mark} ${c.dim(text.length > 22 ? `${text.slice(0, 21)}…` : text)}`;
  });
  const lines = [cutAnsi(head, width)];
  if (items.length) lines.push(`  ${cutAnsi(items.join('  '), Math.max(8, width - 2))}`);
  return lines;
}

interface BoxFrame {
  lines: string[];
  cursorRow: number;
  cursorCol: number;
  showCursor: boolean;
}

function buildPalette(menu: SelectItem[], index: number, width: number, rows: number): BoxFrame {
  const chatMin = Math.max(4, Math.floor(rows * 0.35));
  const visible = Math.min(menu.length, Math.max(1, rows - chatMin - 5));
  const offset = Math.max(0, Math.min(index - visible + 1, menu.length - visible));
  const lines = [''];
  for (let i = 0; i < visible; i++) {
    const item = menu[offset + i];
    const name = `${item.cmd ?? ''}${item.hint ? ` ${item.hint}` : ''}`.padEnd(20);
    const desc = item.desc || '';
    if (offset + i === index) {
      const text = cutAnsi(` ${name}${desc}`, width);
      lines.push(c.selected(text + ' '.repeat(Math.max(0, width - visualWidth(text)))));
    } else {
      lines.push(`${c.peach(` ${name}`)}${c.dim(desc)}`);
    }
  }
  lines.push(c.dim('─'.repeat(width)));
  lines.push(c.dim('↑↓ pilih · tab lengkapi · enter jalankan · esc tutup'));
  lines.push('');
  lines.push(...statusLines(width));
  return { lines, cursorRow: 0, cursorCol: 0, showCursor: false };
}

function buildComposerBox(width: number, rows: number): BoxFrame {
  const input = state.input;
  const menu = input?.active ? (input.menu || []) : [];
  if (menu.length && input) return buildPalette(menu, input.menuIndex, width, rows);

  const line = input?.active ? input.line : '';
  const contentW = Math.max(10, width);
  const promptW = 4;
  const bodyW = Math.max(6, contentW - promptW);
  const prefix = `  ${c.gold('›')} `;
  const cont = '    ';
  const allLines: string[] = [];
  for (const seg of line.split('\n')) {
    const parts = wrapAnsi(seg, bodyW);
    parts.forEach((p, i) => allLines.push(`${i === 0 ? prefix : cont}${p}`));
  }
  const shownLines = input?.active && !line && !state.attachment && input.menuSource
    ? [`${prefix}${c.dim('Ketik pesan… (/ untuk menu · F2 gambar)')}`]
    : allLines;
  const maxInputRows = Math.max(1, rows - 8);
  const hidden = Math.max(0, shownLines.length - maxInputRows);
  const inputLines = hidden ? shownLines.slice(-maxInputRows) : shownLines;
  const inputRows = inputLines.length;

  const bg = raw('userBlock') || '48;5;236';
  const blockRow = (text: string) => {
    const cut = cutAnsi(text, contentW);
    const padded = (cut + ' '.repeat(Math.max(0, contentW - visualWidth(cut))))
      .replace(/\x1b\[0m/g, `\x1b[0m\x1b[${bg}m`);
    return `\x1b[${bg}m${padded}\x1b[0m`;
  };

  const status = state.status();
  const statusLine = statusText({ left: status.left || '', right: status.right || '' }, width);
  const scrollLine = state.scroll > 0
    ? c.lav(` ↑ ${state.scroll} baris · PgDn / shift+↓ turun`)
    : null;
  const confirmLines = (() => {
    if (!state.confirm) return [];
    const wrapped = wrapBubble(stripEsc(state.confirm.text), Math.max(16, width - 6));
    return [
      ...wrapped.map((t, i) => `${i === 0 ? c.gold('?') : ' '} ${t}`),
      `  ${c.dim('enter=ya · esc=batal')}`,
    ];
  })();
  const attachMark = state.attachment?.type === 'doc' ? '📄' : '📎';
  const attachText = state.attachment
    ? `${c.gold(attachMark)} ${c.dim(`${state.attachment.name} · ${Math.max(1, Math.round(state.attachment.bytes / 1024))} kB · backspace hapus`)}`
    : state.clipBusy ? c.dim('Membaca clipboard…')
      : state.clipNotice ? `${c.maroon('⚠')} ${c.dim(state.clipNotice)}` : null;
  const attachLine = input?.active && !state.popup && attachText ? blockRow(`${cont}${attachText}`) : null;

  const todo = todoLines(width);
  const lines = [
    ...todo,
    ...(scrollLine ? [scrollLine] : []),
    ...confirmLines,
    blockRow(''),
    ...(attachLine ? [attachLine] : []),
    ...inputLines.map((ln) => blockRow(ln)),
    blockRow(''),
    '',
    statusLine,
  ];

  let cursorRow = 0;
  let cursorCol = 1;
  if (input?.active) {
    const segs = line.slice(0, input.cursor || 0).split('\n');
    let row = 0;
    for (const seg of segs) row += Math.max(1, wrapAnsi(seg, bodyW).length);
    row -= 1;
    const last = segs[segs.length - 1];
    const colPos = visualWidth(last) % bodyW;
    cursorRow = todo.length + (scrollLine ? 1 : 0) + confirmLines.length + 1
      + (attachLine ? 1 : 0)
      + Math.max(0, Math.min(row - hidden, inputRows - 1));
    cursorCol = promptW + colPos;
  }
  return { lines, cursorRow, cursorCol, showCursor: Boolean(input?.active) };
}

function buildPopupBlock(width: number, rows: number): BoxFrame {
  const p = state.popup!;

  if (p.text) {
    const shown = p.secret ? '•'.repeat(p.query.length) : stripEsc(p.query);
    const label = p.label ? `${p.label} ` : '';
    const contentW = Math.max(12, Math.max(30, Math.min(88, width - 4)) - 4);
    const descLines: InfoRow[] = (p.desc || []).flatMap((t) =>
      wrapPlain(t, contentW).map((ln): InfoRow => ({ text: ln, style: c.dim })));
    const body: InfoRow[] = [
      ...descLines,
      { text: '' },
      { text: `${c.peach(label)}${shown}` },
      { text: p.error ? `⚠ ${p.error}` : '', style: p.error ? c.maroon : null },
    ];
    const panel = panelLines({
      title: p.title,
      body,
      foot: 'enter simpan · esc batal',
      width,
    });
    const cursorRow = 3 + descLines.length + 1;
    const cursorCol = panel.left + panel.padX + visualWidth(label) + visualWidth(shown);
    return {
      lines: panel.lines,
      cursorRow,
      cursorCol: Math.min(panel.left + panel.padX + panel.contentW - 1, cursorCol),
      showCursor: true,
    };
  }

  const visible = Math.min(Math.max(p.filtered.length, 1), MAX_POPUP, Math.max(1, rows - 9));
  if (p.index < 0) p.index = 0;
  if (p.filtered.length && p.index >= p.filtered.length) p.index = p.filtered.length - 1;
  const maxOffset = Math.max(0, p.filtered.length - visible);
  if (p.index < p.offset) p.offset = p.index;
  if (p.index >= p.offset + visible) p.offset = p.index - visible + 1;
  p.offset = Math.min(Math.max(0, p.offset), maxOffset);

  const body: InfoRow[] = [
    { text: `${c.bold('saring')}${c.dim(' ›')} ${stripEsc(p.query)}` },
    { text: '' },
  ];
  if (!p.filtered.length) {
    body.push({ text: '(tidak ada hasil)', style: c.dim });
    for (let i = 1; i < visible; i++) body.push({ text: '' });
  } else {
    const slice = p.filtered.slice(p.offset, p.offset + visible);
    for (let i = 0; i < visible; i++) {
      const item = slice[i];
      if (!item) { body.push({ text: '' }); continue; }
      const val = String(item.value ?? item.label ?? item.cmd ?? '');
      body.push(itemText(item, p.offset + i === p.index, p.multi && p.picked.has(val), p.multi));
    }
  }

  const panel = panelLines({
    title: p.title,
    body,
    foot: p.multi ? '↑↓ pilih · spasi centang (maks 4) · ↵ mulai · esc batal' : '↑↓ pilih · ↵ terapkan · esc batal',
    width,
  });
  const qWidth = Math.min(visualWidth(p.query), Math.max(0, panel.contentW - 9));
  return {
    lines: panel.lines,
    cursorRow: 3,
    cursorCol: Math.min(panel.left + panel.padX + panel.contentW - 1, panel.left + panel.padX + 9 + qWidth),
    showCursor: true,
  };
}

function buildSplash(width: number, rows: number): BoxFrame {
  const boxW = Math.max(40, Math.min(76, width - 6));
  const left = Math.max(0, Math.floor((width - boxW) / 2));
  const pad = ' '.repeat(left);
  const box = buildComposerBox(boxW, Math.max(12, rows - 4));
  const logo = logoRows();
  const notes = stripEsc(state.splashNote).split('\n').map((l) => l.trim()).filter(Boolean)
    .flatMap((l) => wrapPlain(l, Math.min(boxW, Math.max(20, width - 10))));
  const tagline = `${c.gold(`v${VERSION}`)} ${c.dim('· chat AI di terminal · BYOK · nol server')}`;
  const hints = `${c.gold('shift+tab')} ${c.dim('persona')}    ${c.gold('/')} ${c.dim('menu')}    ${c.gold('F2')} ${c.dim('gambar')}`;
  const center = (s: string) => ' '.repeat(Math.max(0, Math.floor((width - visualWidth(s)) / 2))) + s;
  const logoColor = [c.amber, c.gold, c.amberHi];

  const block: string[] = [];
  logo.forEach((row, i) => block.push(center((logoColor[i] || c.gold)(row))));
  block.push('');
  block.push(center(tagline));
  if (notes.length) {
    block.push('');
    for (const n of notes) block.push(center(c.gold(n)));
  }
  const boxStart = block.length;
  for (const l of box.lines) block.push(`${pad}${l}`);
  block.push('');
  block.push(center(hints));

  const top = Math.max(0, Math.floor((rows - block.length) / 2));
  const lines = Array<string>(rows).fill('');
  for (let i = 0; i < block.length && top + i < rows; i++) lines[top + i] = block[i];
  return {
    lines,
    cursorRow: Math.min(rows - 1, top + boxStart + box.cursorRow),
    cursorCol: Math.min(width - 1, left + box.cursorCol),
    showCursor: box.showCursor,
  };
}

function paint(frame: string[], width: number, rows: number, cursorRow: number, cursorCol: number, showCursor: boolean): void {
  let out = state.needClear ? '\x1b[2J' : '';
  state.needClear = false;
  out += '\x1b[?25l\x1b[H';
  for (let i = 0; i < rows; i++) {
    out += fitLine(frame[i] || '', width) + '\x1b[K';
    if (i < rows - 1) out += '\r\n';
  }
  out += `\x1b[${cursorRow + 1};${cursorCol + 1}H`;
  out += showCursor ? '\x1b[?25h' : '\x1b[?25l';
  process.stdout.write(out);
}

export function render(): void {
  if (!tty() || state.closed) return;

  const cols = process.stdout.columns || 80;
  const rows = process.stdout.rows || 24;
  const width = Math.max(20, cols - 1);
  state.cols = cols;
  state.rows = rows;

  if (state.splash && !state.popup) {
    const sp = buildSplash(width, rows);
    paint(sp.lines, width, rows, sp.cursorRow, sp.cursorCol, sp.showCursor);
    return;
  }

  const box = buildComposerBox(width, rows);
  const chatH = Math.max(1, rows - box.lines.length);
  const wrapped = transcriptLines(width);
  const maxScroll = Math.max(0, wrapped.length - chatH);
  if (state.scroll > 0 && state.scrollTotal && state.scrollWidth === width && wrapped.length > state.scrollTotal) {
    state.scroll += wrapped.length - state.scrollTotal;
  }
  state.scrollTotal = wrapped.length;
  state.scrollWidth = width;
  state.scroll = Math.min(Math.max(0, state.scroll), maxScroll);
  const end = wrapped.length - state.scroll;
  const start = Math.max(0, end - chatH);
  const chat: string[] = [];
  for (let i = 0; i < chatH; i++) chat.push(wrapped[start + i] || '');
  state.chatH = chatH;
  state.chatStart = start;
  state.wrapWidth = width;
  const range = selectionRange();
  if (range) {
    for (let i = 0; i < chatH; i++) {
      const line = start + i;
      if (line < range.a.line || line > range.b.line) continue;
      const from = line === range.a.line ? range.a.col : 0;
      const to = line === range.b.line ? range.b.col : width;
      if (to > from) chat[i] = markSelection(chat[i], from, to);
    }
  }

  let frame = [...chat, ...box.lines];
  if (frame.length < rows) frame.push(...Array<string>(rows - frame.length).fill(''));
  frame = frame.slice(0, rows);

  let cursorRow: number;
  let cursorCol: number;
  let showCursor: boolean;
  if (state.info) {
    const panel = panelLines({ title: state.info.title, body: state.info.body, foot: state.info.foot, width, maxW: 72 });
    const top = Math.max(0, Math.floor((rows - panel.lines.length) / 2));
    const dimmed = frame.map((ln) => `\x1b[2m${plain(ln)}\x1b[0m`);
    for (let i = 0; i < panel.lines.length; i++) {
      const target = top + i;
      if (target < 0 || target >= rows) continue;
      dimmed[target] = fitLine(panel.lines[i], width);
    }
    frame = dimmed;
    cursorRow = rows - 1;
    cursorCol = 0;
    showCursor = false;
  } else if (state.popup) {
    const pop = buildPopupBlock(width, rows);
    const top = Math.max(0, Math.floor((rows - pop.lines.length) / 2));
    const dimmed = frame.map((ln) => `\x1b[2m${plain(ln)}\x1b[0m`);
    for (let i = 0; i < pop.lines.length; i++) {
      const target = top + i;
      if (target < 0 || target >= rows) continue;
      dimmed[target] = fitLine(pop.lines[i], width);
    }
    frame = dimmed;
    cursorRow = Math.min(rows - 1, top + pop.cursorRow);
    cursorCol = Math.min(width - 1, pop.cursorCol);
    showCursor = pop.showCursor;
  } else {
    cursorRow = Math.min(rows - 1, chatH + box.cursorRow);
    cursorCol = Math.min(width - 1, box.cursorCol);
    showCursor = box.showCursor;
  }

  paint(frame, width, rows, cursorRow, cursorCol, showCursor);
}

export function renderNow(): void {
  if (state.renderTimer) {
    clearTimeout(state.renderTimer);
    state.renderTimer = null;
  }
  render();
}

export function scheduleRender(delay = 40): void {
  if (!tty() || state.closed || state.renderTimer) return;
  state.renderTimer = setTimeout(() => {
    state.renderTimer = null;
    render();
  }, delay);
}
