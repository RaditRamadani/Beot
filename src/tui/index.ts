// TUI full-screen ala OpenCode (alternate screen): public API, keypress dispatcher & editor.
import readline, { type Key } from 'node:readline';
import { c, userPrompt } from '../ui/theme.js';
import { readClipboard } from '../lib/clipboard.js';
import { filterCommands } from '../lib/commands.js';
import type { Attachment, CommandItem, DiffLine, InfoRow, SelectItem, StatusBar, TodoItem } from '../types.js';
import { stripEsc, plain, visualWidth, wrapAnsi } from './ansi.js';
import { codeLine, mdLine, tableLines, ledgerLine } from './markdown.js';
import { state, tty, pushLine, SPIN, type InputState } from './state.js';
import { handleMouseSeq, selectionText, copySelection } from './selection.js';
import { render, renderNow, scheduleRender, transcriptLines, userBlockLines } from './render.js';

export { stripEsc, visualWidth, wrapAnsi, tableLines, ledgerLine, renderNow };

function onResize(): void {
  state.sel = null;
  state.mouseDrag = false;
  state.needClear = true;
  scheduleRender();
}

function onExit(): void {
  try { process.stdin.setRawMode?.(false); } catch { /* bukan TTY */ }
  try { process.stdout.write(`${state.inAlt ? '\x1b[?1049l' : ''}\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?2004l\x1b[?25h`); } catch { /* abaikan */ }
}

function ensureKeypress(): void {
  if (!state.keypressReady) {
    readline.emitKeypressEvents(process.stdin, { escapeCodeTimeout: 30 } as unknown as readline.Interface);
    state.keypressReady = true;
  }
}

export function init(): void {
  if (state.started) return;
  state.started = true;
  if (!tty()) return;
  state.splash = true;
  state.cols = process.stdout.columns || 80;
  state.rows = process.stdout.rows || 24;
  process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H\x1b[?2004h\x1b[?1000h\x1b[?1002h\x1b[?1006h');
  state.inAlt = true;
  process.stdout.on('resize', onResize);
  if (!state.exitGuard) {
    state.exitGuard = true;
    process.on('exit', onExit);
  }
  ensureKeypress();
  process.stdin.on('keypress', dispatchKey);
  try { process.stdin.setRawMode?.(true); } catch { /* bukan TTY */ }
  process.stdin.resume();
}

// ---------- transcript buffer ----------

function commitBotLine(line: string): void {
  const m = /^\s*```(.*)$/.exec(line);
  if (m) {
    if (state.code) {
      pushLine(`${c.codeBar('▐')} ${c.dim('end')}`);
      state.code = null;
    } else {
      const lang = m[1].trim();
      state.code = { lang, n: 0 };
      pushLine(`${c.codeBar('▐')} ${c.dim(lang || 'code')}`);
    }
    return;
  }
  if (state.code) {
    state.code.n += 1;
    pushLine(codeLine(line, state.code.n, state.code.lang));
    return;
  }
  pushLine(mdLine(line));
}

export function diffBlock(lines: DiffLine[], label = ''): void {
  if (!tty()) {
    for (const line of lines) process.stdout.write(`${line.gap ? '     ⋮' : `${line.type}${line.text}`}\n`);
    return;
  }
  state.code = null;
  if (state.live) { pushLine(state.live); state.live = ''; }
  pushLine(`${c.codeBar('▐')} ${c.dim(stripEsc(label || 'selisih'))}`);
  for (const line of lines) {
    if (line.gap) {
      pushLine(c.dim('     ⋮'));
      continue;
    }
    const n = line.newNo ?? line.oldNo ?? '';
    pushLine(codeLine(`${line.type}${stripEsc(line.text)}`, n, 'diff'));
  }
  render();
}

export interface LogMark {
  lines: number;
  live: string;
}

export function markLog(): LogMark {
  return { lines: state.lines.length, live: state.live };
}

export function rollbackLog(mark: LogMark | null): void {
  if (!mark) return;
  state.lines.length = Math.min(state.lines.length, mark.lines);
  state.live = mark.live;
  state.code = null;
  state.sel = null;
  state.mouseDrag = false;
  render();
}

export function log(text = ''): void {
  if (!tty()) {
    process.stdout.write(`${text}\n`);
    return;
  }
  state.code = null;
  if (state.live) { pushLine(state.live); state.live = ''; }
  const s = String(text).replace(/\r/g, '');
  for (const line of s.split('\n')) pushLine(line);
  render();
}

export function append(text: string): void {
  if (!tty()) {
    process.stdout.write(String(text));
    return;
  }
  state.live += stripEsc(String(text).replace(/\r/g, ''));
  let idx: number;
  while ((idx = state.live.indexOf('\n')) !== -1) {
    commitBotLine(state.live.slice(0, idx));
    state.live = state.live.slice(idx + 1);
  }
  scheduleRender(20);
}

export function thoughtBlock(ms: number, text: string): void {
  const secs = (Math.max(0, ms) / 1000).toFixed(1);
  const id = ++state.thoughtSeq;
  state.thoughts.set(id, stripEsc(String(text || '')).replace(/\r/g, ''));
  if (state.thoughts.size > 50) {
    const firstKey = state.thoughts.keys().next().value;
    if (firstKey !== undefined) state.thoughts.delete(firstKey);
  }
  log(`${c.dim(`✻ berpikir · ${secs}s`)}\u0001${id}\u0001`);
  log('');
}

export function clearLog(): void {
  if (!tty()) return;
  state.lines = [];
  state.live = '';
  state.todos = [];
  state.thoughts.clear();
  state.expanded.clear();
  state.thoughtRows.clear();
  state.scroll = 0;
  state.code = null;
  state.sel = null;
  state.mouseDrag = false;
  render();
}

export function startLoading(text = 'Memikir'): void {
  if (!tty()) return;
  if (state.spin.active) {
    state.spin.text = text;
    state.spin.custom = '';
    state.spin.started = Date.now();
    return;
  }
  state.code = null;
  state.spin.active = true;
  state.spin.frame = 0;
  state.spin.text = text;
  state.spin.custom = '';
  state.spin.started = Date.now();
  state.spin.timer = setInterval(() => {
    state.spin.frame = (state.spin.frame + 1) % SPIN.length;
    render();
  }, 90);
  render();
}

export function stopLoading(): void {
  if (!state.spin.active) return;
  if (state.spin.timer) clearInterval(state.spin.timer);
  state.spin.timer = null;
  state.spin.active = false;
  render();
}

export function toolProgress(text: string): void {
  if (!tty()) return;
  if (!state.spin.active) startLoading(text);
  else state.spin.custom = text;
}

export function beginInterrupt(onAbort: () => void): void {
  if (!tty() || state.interrupt) return;
  state.interrupt = onAbort;
}

export function endInterrupt(): void {
  state.interrupt = null;
}

export function setTitle(text: string): void {
  if (!tty()) return;
  process.stdout.write(`\x1b]0;${text}\x07`);
}

export function bell(): void {
  if (!tty()) return;
  process.stdout.write('\x07');
}

export function info({ title = null, body = [], foot = 'esc / enter tutup' }: { title?: string | null; body?: InfoRow[]; foot?: string } = {}): Promise<void> {
  if (!tty()) {
    if (title) process.stdout.write(`${title}\n`);
    for (const item of body) {
      process.stdout.write(`${item.text || ''}${item.right ? `  ${item.right}` : ''}\n`);
    }
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    state.info = { title, body, foot, resolve };
    render();
  });
}

export function setStatus(fn: () => StatusBar): void {
  state.status = fn;
  scheduleRender();
}

export function setSplashNote(text: string): void {
  state.splashNote = String(text || '');
  scheduleRender();
}

export function setSplash(on: boolean): void {
  state.splash = Boolean(on);
  renderNow();
}

export function isSplash(): boolean {
  return Boolean(state.splash);
}

export function setTodos(list: TodoItem[]): void {
  state.todos = Array.isArray(list) ? list : [];
  render();
}

export function takeAttachment(): Attachment | null {
  const a = state.attachment;
  state.attachment = null;
  state.clipNotice = '';
  return a;
}

export function confirmInline(text: string): Promise<boolean> {
  if (!tty()) return Promise.resolve(false);
  return new Promise((resolve) => {
    state.confirm = { text: String(text), resolve };
    render();
  });
}

export function setFileSuggest(fn: (token: string) => SelectItem[]): void {
  state.fileSuggest = fn;
}

export function takeAtFiles(): string[] {
  const list = state.atPicked;
  state.atPicked = [];
  return list;
}

// ---------- clipboard & scroll ----------

async function requestClipboard(): Promise<void> {
  if (state.clipBusy || state.closed) return;
  state.clipBusy = true;
  state.clipNotice = '';
  renderNow();
  let res = null;
  try {
    res = await readClipboard();
  } finally {
    state.clipBusy = false;
  }
  if (!res) return renderNow();
  if (res.type === 'error') {
    state.clipNotice = res.message;
    return renderNow();
  }
  if (res.type === 'image' || res.type === 'doc') {
    if (state.popup) {
      state.clipNotice = 'Lampiran hanya bisa dipakai di prompt chat.';
      return renderNow();
    }
    state.attachment = res;
    state.clipNotice = '';
    return renderNow();
  }
  if (res.type === 'text' && res.text) {
    state.clipNotice = '';
    const text = res.text.replace(/\t/g, '  ').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
    if (state.insertText) return state.insertText(text);
    if (state.typeahead.length < 1000) {
      state.typeahead += text.slice(0, 1000 - state.typeahead.length);
    }
    renderNow();
  }
}

function scrollPage(dir: number): void {
  const step = Math.max(1, (state.rows || 24) - 12);
  state.scroll = Math.max(0, state.scroll + dir * step);
  renderNow();
}

function scrollBy(lines: number): void {
  state.scroll = Math.max(0, state.scroll + lines);
  renderNow();
}

// ---------- global keypress dispatcher ----------

function dispatchKey(str: string | undefined, key: Key = {}): void {
  if (state.closed) return;
  if (state.info) {
    const name = key.name || '';
    if (name === 'pageup' || key.sequence === '\x1b[5~') { scrollPage(1); return; }
    if (name === 'pagedown' || key.sequence === '\x1b[6~') { scrollPage(-1); return; }
    if (name === 'escape' || name === 'return' || name === 'enter' || name === 'q' || (key.ctrl && name === 'c')) {
      const done = state.info;
      state.info = null;
      render();
      done.resolve();
    }
    return;
  }
  if (state.mouseBuf) {
    state.mouseBuf += typeof str === 'string' ? str : (key.sequence || '');
    if (state.mouseBuf.length > 40) state.mouseBuf = null;
    else if (/[Mm]$/.test(state.mouseBuf)) {
      const seq = state.mouseBuf;
      state.mouseBuf = null;
      handleMouseSeq(seq, { scrollBy, renderNow, getTranscript: transcriptLines });
    }
    return;
  }
  if (key.sequence === '\x1b[<' || (typeof str === 'string' && str.startsWith('\x1b[<'))) {
    const seq = typeof str === 'string' ? str : '\x1b[<';
    if (/^\x1b\[<\d+;\d+;\d+[Mm]$/.test(seq)) handleMouseSeq(seq, { scrollBy, renderNow, getTranscript: transcriptLines });
    else state.mouseBuf = seq;
    return;
  }
  if (state.confirm) {
    const name = key.name || '';
    if (name === 'return' || name === 'enter') {
      const done = state.confirm;
      state.confirm = null;
      render();
      done.resolve(true);
      return;
    }
    if (name === 'escape') {
      const done = state.confirm;
      state.confirm = null;
      render();
      done.resolve(false);
      return;
    }
    if (name === 'pageup') { scrollPage(1); return; }
    if (name === 'pagedown') { scrollPage(-1); return; }
    return;
  }
  const pasteKey = (key.ctrl && key.name === 'v')
    || (key.shift && key.name === 'insert')
    || key.name === 'f2';
  if (state.exitArmed && !(key.ctrl && key.name === 'c')) state.exitArmed = 0;
  if (pasteKey) {
    requestClipboard();
    return;
  }
  if (state.editor) {
    state.editor(str, key);
    return;
  }
  if (key.name === 'pageup' || key.sequence === '\x1b[5~') { scrollPage(1); return; }
  if (key.name === 'pagedown' || key.sequence === '\x1b[6~') { scrollPage(-1); return; }
  if ((key.name === 'up' || key.name === 'down') && (key.shift || key.ctrl)) {
    scrollPage(key.name === 'up' ? 1 : -1);
    return;
  }
  if (state.interrupt && key.name === 'escape') {
    state.interrupt();
    return;
  }
  if (key.ctrl || key.meta) return;
  if (key.name === 'backspace') {
    state.typeahead = state.typeahead.slice(0, -1);
    return;
  }
  if (str && !/[\x00-\x1f\x7f]/.test(str) && state.typeahead.length < 1000) {
    state.typeahead += str;
  }
}

// ---------- piped stdin ----------

let pipedStarted = false;
let pipedEof = false;
let pipedBuf = '';
const pipedQueue: string[] = [];
const pipedWaiters: Array<(value: string | null) => void> = [];

function onPipedData(chunk: string): void {
  pipedBuf += chunk;
  let idx: number;
  while ((idx = pipedBuf.indexOf('\n')) !== -1) {
    const line = pipedBuf.slice(0, idx).replace(/\r$/, '');
    pipedBuf = pipedBuf.slice(idx + 1);
    const waiter = pipedWaiters.shift();
    if (waiter) waiter(line);
    else pipedQueue.push(line);
  }
}

function onPipedEnd(): void {
  if (pipedBuf) {
    const line = pipedBuf.replace(/\r$/, '');
    pipedBuf = '';
    const waiter = pipedWaiters.shift();
    if (waiter) waiter(line);
    else pipedQueue.push(line);
  }
  pipedEof = true;
  while (pipedWaiters.length) pipedWaiters.shift()?.(null);
}

function askPiped(promptText: string): Promise<string | null> {
  if (!pipedStarted) {
    pipedStarted = true;
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onPipedData);
    process.stdin.on('end', onPipedEnd);
    process.stdin.resume();
  }
  process.stdout.write(promptText);
  if (pipedQueue.length) {
    const line = (pipedQueue.shift() || '').trim();
    if (line) process.stdout.write(`${line}\n`);
    return Promise.resolve(line);
  }
  if (pipedEof) return Promise.resolve(null);
  return new Promise((resolve) => {
    pipedWaiters.push((value) => {
      if (value === null) return resolve(null);
      const line = value.trim();
      if (line) process.stdout.write(`${line}\n`);
      resolve(line);
    });
  });
}

// ---------- ask (composer / select popup / text popup) ----------

export interface AskOptions {
  menu?: CommandItem[] | null;
  select?: SelectItem[] | null;
  secret?: boolean;
  text?: {
    label?: string;
    desc?: string | string[];
    secret?: boolean;
    value?: string;
    validate?: ((v: string) => string) | null;
  } | null;
  onShiftTab?: (() => void) | null;
  multi?: boolean;
}

export function ask(promptText: string, {
  menu = null, select = null, secret = false, text = null, onShiftTab = null, multi = false,
}: AskOptions = {}): Promise<string | null> {
  init();
  if (!tty()) return (select || text) ? Promise.resolve(null) : askPiped(promptText);
  ensureKeypress();

  const input: InputState = {
    active: !select && !text,
    prompt: (select || text) ? userPrompt() : promptText,
    secret,
    line: '',
    cursor: 0,
    menuSource: menu,
    menu: [],
    menuIndex: 0,
    dismissed: false,
    hist: -1,
    draft: '',
    pasting: false,
    pasteBuf: '',
    pasteCR: false,
  };
  state.input = input;
  state.atPicked = [];
  if (select) {
    const start = Math.max(0, select.findIndex((x) => x && x.cur));
    state.popup = {
      title: plain(promptText).trim() || 'Pilih',
      source: [...select],
      filtered: [...select],
      query: '',
      index: start,
      offset: start,
      multi,
      picked: new Set(),
    };
  } else if (text) {
    state.popup = {
      text: true,
      title: plain(promptText).trim() || 'Input',
      label: text.label || '',
      desc: Array.isArray(text.desc) ? text.desc : (text.desc ? [text.desc] : []),
      secret: Boolean(text.secret),
      query: text.value || '',
      validate: typeof text.validate === 'function' ? text.validate : null,
      error: '',
    };
  } else {
    state.popup = null;
  }

  return new Promise<string | null>((resolve) => {
    let done = false;

    function finish(value: string | string[] | null): void {
      if (done) return;
      done = true;
      state.editor = null;
      state.insertText = null;
      const typed = input.active ? input.line : '';
      const attached = input.active ? state.attachment : null;
      const mark = attached?.type === 'doc' ? '📄' : '📎';
      const shown = attached
        ? `${typed}${typed ? '\n' : ''}${mark} ${attached.name}`
        : typed;
      state.popup = null;
      state.splash = false;
      state.input = { ...input, active: false, line: '', cursor: 0 };
      if ((typed || attached) && !input.secret) {
        if (typed.trim().startsWith('/')) {
          log(`${c.lav('›')} ${c.dim(typed)}`);
        } else {
          const width = Math.max(20, (process.stdout.columns || 80) - 1);
          log(userBlockLines(shown, width).join('\n'));
        }
      } else {
        render();
      }
      resolve(value as string | null);
    }

    function cancel(): void {
      shutdown('Keluar.');
      process.exit(0);
    }

    function refreshMenu(): void {
      if (!input.line) input.dismissed = false;
      let next: SelectItem[] = [];
      let kind: 'cmd' | 'file' = 'cmd';
      const at = input.dismissed ? null : /@([^\s@]*)$/.exec(input.line);
      if (at && state.fileSuggest && !input.line.includes('\n')) {
        next = state.fileSuggest(at[1]) || [];
        kind = 'file';
      } else if (input.menuSource && !input.dismissed && !input.line.includes('\n')) {
        next = filterCommands(input.line, input.menuSource);
      }
      const changed = next.length !== input.menu.length
        || next.some((item, i) => item.cmd !== input.menu[i]?.cmd);
      input.menu = next;
      input.menuKind = kind;
      if (changed) input.menuIndex = 0;
      if (input.menuIndex >= input.menu.length) input.menuIndex = Math.max(0, input.menu.length - 1);
    }

    function insertFilePick(filePath: string): void {
      input.line = input.line.replace(/@([^\s@]*)$/, `@${filePath} `);
      input.cursor = input.line.length;
      if (!state.atPicked.includes(filePath)) state.atPicked.push(filePath);
      input.dismissed = false;
      refreshMenu();
      renderNow();
    }

    function edit(fn: () => void): void {
      fn();
      input.hist = -1;
      refreshMenu();
      renderNow();
    }

    function insert(ch: string): void {
      input.line = input.line.slice(0, input.cursor) + ch + input.line.slice(input.cursor);
      input.cursor += ch.length;
      input.hist = -1;
      refreshMenu();
      renderNow();
    }

    function syncPopup(): void {
      const p = state.popup;
      if (!p || p.text) return;
      const q = p.query.trim().toLowerCase();
      p.filtered = q
        ? p.source.filter((it) => `${it.label ?? it.cmd ?? ''} ${it.desc || ''}`.toLowerCase().includes(q))
        : p.source;
      p.index = 0;
      p.offset = 0;
    }

    function onPopupKey(str: string | undefined, key: Key): void {
      const p = state.popup;
      if (!p) return;
      const name = key.name || '';
      if (key.ctrl && name === 'c') return;
      if (key.ctrl && name === 'd') return finish(null);
      if (name === 'escape') return finish(null);
      if (name === 'return' || name === 'enter') {
        if (p.text) {
          const err = typeof p.validate === 'function' ? p.validate(p.query) : '';
          if (err) { p.error = err; renderNow(); return; }
          return finish(p.query);
        }
        const item = p.filtered[p.index];
        if (!item) return;
        if (p.multi) {
          const val = (it: SelectItem) => String(it.value ?? it.label ?? '');
          const picked = p.source.filter((it) => p.picked.has(val(it))).map(val);
          if (!picked.length) return finish(item ? [val(item)] : []);
          return finish(picked);
        }
        return finish(item.value ?? item.cmd ?? item.label ?? null);
      }
      if (p.text) {
        if (name === 'backspace') {
          p.error = '';
          if (p.query) { p.query = p.query.slice(0, -1); renderNow(); }
          return;
        }
        if (key.ctrl || key.meta) return;
        if (str && !/[\x00-\x1f\x7f]/.test(str)) {
          p.query += str;
          p.error = '';
          renderNow();
        }
        return;
      }
      if (name === 'up') {
        if (p.filtered.length) p.index = (p.index - 1 + p.filtered.length) % p.filtered.length;
        return renderNow();
      }
      if (name === 'down') {
        if (p.filtered.length) p.index = (p.index + 1) % p.filtered.length;
        return renderNow();
      }
      if (name === 'home') { p.index = 0; return renderNow(); }
      if (name === 'end') { p.index = Math.max(0, p.filtered.length - 1); return renderNow(); }
      if (name === 'backspace') {
        if (p.query) { p.query = p.query.slice(0, -1); syncPopup(); renderNow(); }
        return;
      }
      if (key.ctrl || key.meta) return;
      if (name === 'space' && p.multi && p.filtered.length) {
        const item = p.filtered[p.index];
        const val = String(item.value ?? item.label ?? '');
        if (p.picked.has(val)) p.picked.delete(val);
        else if (p.picked.size < 4) p.picked.add(val);
        return renderNow();
      }
      if (str && !/[\x00-\x1f\x7f]/.test(str)) {
        p.query += str;
        syncPopup();
        renderNow();
      }
    }

    function historyMove(dir: number): void {
      if (!state.history.length) return;
      if (dir < 0) {
        if (input.hist === -1) { input.draft = input.line; input.hist = state.history.length - 1; }
        else if (input.hist > 0) input.hist--;
        input.line = state.history[input.hist];
      } else {
        if (input.hist === -1) return;
        if (input.hist < state.history.length - 1) { input.hist++; input.line = state.history[input.hist]; }
        else { input.hist = -1; input.line = input.draft; }
      }
      input.cursor = input.line.length;
      refreshMenu();
      renderNow();
    }

    function submit(value: string | null): void {
      if (input.menuSource && value) state.history.push(value);
      state.scroll = 0;
      state.sel = null;
      state.mouseDrag = false;
      finish(value);
    }

    function onKey(str: string | undefined, key: Key = {}): void {
      const name = key.name || '';
      if (state.popup) return onPopupKey(str, key);

      if (name === 'paste-start') {
        input.pasting = true;
        input.pasteBuf = '';
        input.pasteCR = false;
        return;
      }
      if (input.pasting) {
        if (name === 'paste-end') {
          input.pasting = false;
          const pasted = input.pasteBuf;
          input.pasteBuf = '';
          if (!pasted) {
            requestClipboard();
            return;
          }
          input.line = input.line.slice(0, input.cursor) + pasted + input.line.slice(input.cursor);
          input.cursor += pasted.length;
          input.hist = -1;
          refreshMenu();
          renderNow();
          return;
        }
        let ch = str;
        if (ch === '\r') { ch = '\n'; input.pasteCR = true; }
        else if (ch === '\n') {
          if (input.pasteCR) { input.pasteCR = false; return; }
        } else input.pasteCR = false;
        if (ch === '\t') ch = '  ';
        if (!ch || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(ch)) return;
        input.pasteBuf += ch;
        return;
      }
      if (name === 'paste-end') return;

      if (key.ctrl && name === 'o' && input.active && !input.line) return finish('/files');
      if (key.ctrl && name === 'c') {
        if (state.sel) {
          const selected = selectionText(transcriptLines(state.wrapWidth || 80));
          state.sel = null;
          state.mouseDrag = false;
          if (selected.trim()) copySelection(selected);
          return renderNow();
        }
        if (state.exitArmed && Date.now() - state.exitArmed < 1500) {
          state.exitArmed = 0;
          return cancel();
        }
        state.exitArmed = Date.now();
        return log(c.dim('  Tekan Ctrl+C lagi untuk keluar.'));
      }
      if (key.ctrl && name === 'd') {
        if (!input.line) return submit(null);
        if (input.cursor >= input.line.length) return;
        return edit(() => { input.line = input.line.slice(0, input.cursor) + input.line.slice(input.cursor + 1); });
      }
      if (name === 'pageup' || key.sequence === '\x1b[5~') { scrollPage(1); return; }
      if (name === 'pagedown' || key.sequence === '\x1b[6~') { scrollPage(-1); return; }
      if ((name === 'up' || name === 'down') && (key.shift || key.ctrl)) {
        scrollPage(name === 'up' ? 1 : -1);
        return;
      }
      if (name === 'return' || name === 'enter') {
        if (input.menu.length) {
          const item = input.menu[input.menuIndex];
          if (input.menuKind === 'file') return insertFilePick(item.cmd || '');
          input.line = item.cmd || '';
          return submit(input.line);
        }
        return submit(input.line.trim());
      }
      if (name === 'tab' && (key.shift || key.sequence === '\x1b[Z' || str === '\x1b[Z')) {
        if (onShiftTab) { onShiftTab(); return renderNow(); }
        return;
      }
      if (name === 'tab') {
        if (!input.menu.length) return;
        const item = input.menu[input.menuIndex];
        if (input.menuKind === 'file') return insertFilePick(item.cmd || '');
        input.line = `${item.cmd || ''} `;
        input.cursor = input.line.length;
        input.dismissed = false;
        refreshMenu();
        return renderNow();
      }
      if (name === 'escape') {
        if (input.menu.length) { input.dismissed = true; refreshMenu(); renderNow(); }
        return;
      }
      if (name === 'up') {
        if (input.menu.length) {
          input.menuIndex = (input.menuIndex - 1 + input.menu.length) % input.menu.length;
          return renderNow();
        }
        return historyMove(-1);
      }
      if (name === 'down') {
        if (input.menu.length) {
          input.menuIndex = (input.menuIndex + 1) % input.menu.length;
          return renderNow();
        }
        return historyMove(1);
      }
      if (name === 'left') return edit(() => { input.cursor = Math.max(0, input.cursor - 1); });
      if (name === 'right') return edit(() => { input.cursor = Math.min(input.line.length, input.cursor + 1); });
      if (name === 'home') return edit(() => { input.cursor = 0; });
      if (name === 'end') return edit(() => { input.cursor = input.line.length; });
      if (name === 'backspace') {
        if (!input.line && state.attachment) {
          state.attachment = null;
          state.clipNotice = '';
          return renderNow();
        }
        if (!input.line && state.clipNotice) {
          state.clipNotice = '';
          return renderNow();
        }
        return edit(() => {
          if (input.cursor > 0) {
            input.line = input.line.slice(0, input.cursor - 1) + input.line.slice(input.cursor);
            input.cursor--;
          }
        });
      }
      if (name === 'delete') {
        return edit(() => {
          if (input.cursor < input.line.length) {
            input.line = input.line.slice(0, input.cursor) + input.line.slice(input.cursor + 1);
          }
        });
      }
      if (key.ctrl && name === 'u') return edit(() => { input.line = input.line.slice(input.cursor); input.cursor = 0; });
      if (key.ctrl && name === 'k') return edit(() => { input.line = input.line.slice(0, input.cursor); });
      if (key.ctrl && name === 'w') {
        return edit(() => {
          const before = input.line.slice(0, input.cursor);
          const kept = before.replace(/\S+\s*$/, '');
          input.line = kept + input.line.slice(input.cursor);
          input.cursor = kept.length;
        });
      }
      if (key.ctrl || key.meta) return;
      if (str && !/[\x00-\x1f\x7f]/.test(str)) insert(str);
    }

    state.insertText = (pasted) => {
      if (state.popup) {
        state.popup.query += pasted;
        if (state.popup.text) state.popup.error = '';
        else syncPopup();
        return renderNow();
      }
      input.line = input.line.slice(0, input.cursor) + pasted + input.line.slice(input.cursor);
      input.cursor += pasted.length;
      input.hist = -1;
      refreshMenu();
      renderNow();
    };
    state.clipNotice = '';
    if (input.active && state.typeahead) {
      input.line = state.typeahead + input.line;
      input.cursor = input.line.length;
    }
    state.typeahead = '';
    refreshMenu();
    state.editor = onKey;
    renderNow();
  });
}

export function shutdown(message = 'Sampai jumpa.'): void {
  if (state.closed) return;
  state.closed = true;
  if (state.spin.timer) { clearInterval(state.spin.timer); state.spin.timer = null; state.spin.active = false; }

  if (!tty()) {
    if (message) process.stdout.write(`${message}\n`);
    return;
  }

  process.stdout.off('resize', onResize);
  process.stdin.off('keypress', dispatchKey);
  state.editor = null;
  state.interrupt = null;
  try { process.stdin.setRawMode?.(false); } catch { /* bukan TTY */ }
  process.stdin.pause();

  let out = '\x1b[?25h\x1b[?2004l\x1b[?1006l\x1b[?1002l\x1b[?1000l';
  if (state.inAlt) { out += '\x1b[?1049l'; state.inAlt = false; }
  if (message) out += `${message}\r\n`;
  process.stdout.write(out);
}
