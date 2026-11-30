// State internal TUI yang dipakai bersama oleh render, selection, dan input dispatcher.
import type { Key } from 'node:readline';
import type { Attachment, CommandItem, InfoRow, SelectItem, StatusBar, TodoItem } from '../types.js';

export const MAX_POPUP = 10;
export const MAX_LINES = 2000;
export const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
export const THINK_MARK = /\u0001(\d+)\u0001/;

export const tty = (): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY);

export interface InputState {
  active: boolean;
  prompt: string;
  secret: boolean;
  line: string;
  cursor: number;
  menuSource: CommandItem[] | null;
  menu: SelectItem[];
  menuKind?: 'cmd' | 'file';
  menuIndex: number;
  dismissed: boolean;
  hist: number;
  draft: string;
  pasting: boolean;
  pasteBuf: string;
  pasteCR: boolean;
}

export interface SelectPopupState {
  text?: false;
  title: string;
  source: SelectItem[];
  filtered: SelectItem[];
  query: string;
  index: number;
  offset: number;
  multi: boolean;
  picked: Set<string>;
}

export interface TextPopupState {
  text: true;
  title: string;
  label: string;
  desc: string[];
  secret: boolean;
  query: string;
  validate: ((v: string) => string) | null;
  error: string;
}

export type PopupState = SelectPopupState | TextPopupState;

export interface InfoState {
  title: string | null;
  body: InfoRow[];
  foot: string;
  resolve: () => void;
}

export interface ConfirmState {
  text: string;
  resolve: (yes: boolean) => void;
}

export interface SelectionPoint {
  line: number;
  col: number;
}

export interface SelectionState {
  a: SelectionPoint;
  b: SelectionPoint;
}

export interface TuiState {
  started: boolean;
  closed: boolean;
  cols: number;
  rows: number;
  status: () => StatusBar;
  splash: boolean;
  splashNote: string;
  headerH: number;
  input: InputState | null;
  popup: PopupState | null;
  info: InfoState | null;
  history: string[];
  renderTimer: ReturnType<typeof setTimeout> | null;
  keypressReady: boolean;
  exitGuard: boolean;
  lines: string[];
  live: string;
  todos: TodoItem[];
  scroll: number;
  scrollTotal: number;
  scrollWidth: number;
  mouseBuf: string | null;
  confirm: ConfirmState | null;
  exitArmed: number;
  sel: SelectionState | null;
  mouseDrag: boolean;
  chatH: number;
  chatStart: number;
  wrapWidth: number;
  inAlt: boolean;
  needClear: boolean;
  spin: { active: boolean; frame: number; timer: ReturnType<typeof setInterval> | null; text: string; custom: string; started: number };
  code: { lang: string; n: number } | null;
  interrupt: (() => void) | null;
  editor: ((str: string | undefined, key: Key) => void) | null;
  typeahead: string;
  atPicked: string[];
  thoughts: Map<number, string>;
  expanded: Set<number>;
  thoughtRows: Map<number, number>;
  attachment: Attachment | null;
  clipBusy: boolean;
  clipNotice: string;
  insertText: ((text: string) => void) | null;
  fileSuggest: ((token: string) => SelectItem[]) | null;
  thoughtSeq: number;
}

export const state: TuiState = {
  started: false,
  closed: false,
  cols: 0,
  rows: 0,
  status: () => ({ left: '', right: '' }),
  splash: false,
  splashNote: '',
  headerH: 0,
  input: null,
  popup: null,
  info: null,
  history: [],
  renderTimer: null,
  keypressReady: false,
  exitGuard: false,
  lines: [],
  live: '',
  todos: [],
  scroll: 0,
  scrollTotal: 0,
  scrollWidth: 0,
  mouseBuf: null,
  confirm: null,
  exitArmed: 0,
  sel: null,
  mouseDrag: false,
  chatH: 0,
  chatStart: 0,
  wrapWidth: 80,
  inAlt: false,
  needClear: false,
  spin: { active: false, frame: 0, timer: null, text: '', custom: '', started: 0 },
  code: null,
  interrupt: null,
  editor: null,
  typeahead: '',
  atPicked: [],
  thoughts: new Map(),
  expanded: new Set(),
  thoughtRows: new Map(),
  attachment: null,
  clipBusy: false,
  clipNotice: '',
  insertText: null,
  fileSuggest: null,
  thoughtSeq: 0,
};

export function pushLine(line: string): void {
  state.lines.push(line);
  if (state.lines.length > MAX_LINES) state.lines.splice(0, state.lines.length - MAX_LINES);
}
