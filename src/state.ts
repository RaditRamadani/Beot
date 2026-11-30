// State aplikasi terpusat dan helper tampilan/format bersama.
import path from 'node:path';
import { DEFAULTS } from './lib/config.js';
import { contentChars } from './lib/attach.js';
import { fmtUsd } from './lib/cost.js';
import { banner, c } from './ui/theme.js';
import { log as tuiLog, append as tuiAppend, setStatus, setTitle, stripEsc } from './tui/index.js';
import type { AppState, StatusBar, UsageInfo } from './types.js';

export const CONTEXT_WINDOW = 128000; // perkiraan; sesuaikan bila window model diketahui
const SPLASH_MIN = 44;

export const state: AppState = {
  cfg: { ...DEFAULTS },
  personas: [],
  persona: null,
  skill: null,
  file: null,
  history: [],
  tokens: 0,
  last: { total: 0, prompt: null, completion: null, estimated: false, reported: null },
  session: { requests: 0, tokens: 0, cost: 0 },
  liveModels: { url: null, time: 0, models: [] },
  cwd: process.cwd(),
  extraDirs: [],
  busy: false,
  sessionFile: null,
  autoCompacted: false,
  projectTrusted: true,
  updateLatest: null,
  silent: false,
  headless: false,
  lastTools: [],
  lastError: null,
};

export const say = (text = ''): void => {
  if (state.silent) return;
  tuiLog(`${text}`);
};

export const write = (text: string): void => {
  if (state.silent) return;
  tuiAppend(text);
};

export function estTokens(): number {
  return Math.round(
    state.history.reduce((sum, m) => sum + contentChars(m.content), 0) / 4
    + (state.file?.text.length || 0) / 4,
  );
}

export function usageTotal(u: UsageInfo | null | undefined): number | null {
  if (!u) return null;
  if (typeof u.total_tokens === 'number' && Number.isFinite(u.total_tokens)) return u.total_tokens;
  const p = typeof u.prompt_tokens === 'number' && Number.isFinite(u.prompt_tokens) ? u.prompt_tokens : 0;
  const q = typeof u.completion_tokens === 'number' && Number.isFinite(u.completion_tokens) ? u.completion_tokens : 0;
  return p || q ? p + q : null;
}

export function splashActive(): boolean {
  return Boolean(
    process.stdin.isTTY && process.stdout.isTTY
    && Math.max(30, (process.stdout.columns || 80) - 1) >= SPLASH_MIN,
  );
}

export function renderBanner(): void {
  const w = Math.max(30, (process.stdout.columns || 80) - 1);
  say(banner({
    persona: state.persona?.nama || '-',
    model: stripEsc(state.cfg.model),
    file: state.file?.nama ? stripEsc(state.file.nama) : '',
    width: w,
  }));
}

export function fmtK(n: number): string {
  if (!n) return '0';
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

export function fmtDuration(ms: number): string {
  if (ms < 950) return `${Math.max(10, Math.round(ms / 10) * 10)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function contextPct(tokens: number): number {
  if (!tokens) return 0;
  return Math.min(100, Math.max(1, Math.round((tokens / CONTEXT_WINDOW) * 100)));
}

export function contextBar(tokens: number): string {
  const pct = contextPct(tokens);
  const filled = pct === 0 ? 0 : Math.min(5, Math.max(1, Math.round(pct / 20)));
  const color = pct >= 80 ? c.maroon : pct >= 50 ? c.gold : c.mint;
  return `${color('▓'.repeat(filled))}${c.dim('░'.repeat(5 - filled))} ${c.dim(`${pct}%`)}`;
}

export function composerStatus(): StatusBar {
  const spent = state.session.cost > 0.00005 ? ` ${c.dim(fmtUsd(state.session.cost))}` : '';
  const right = `${c.dim('ctx')} ${contextBar(state.tokens)} ${c.dim(`${fmtK(state.tokens)} tok`)}${spent}`
    + (state.busy ? `  ${c.gold('esc hentikan')}` : `  ${c.dim('/ menu')}`);
  const folder = path.basename(state.cwd) || state.cwd;
  const extra = state.extraDirs.length ? ` +${state.extraDirs.length}` : '';
  return {
    left: `${c.gold(state.persona?.nama || '-')}  ${c.dim(folder)}${c.dim(extra)}  ${stripEsc(state.cfg.model)}`,
    right,
  };
}

// Shift+Tab: giliran persona berikutnya (build ↔ plan, dst).
export function cyclePersona(): void {
  if (!state.personas.length) return;
  const i = state.personas.findIndex((p) => p.nama === state.persona?.nama);
  const next = state.personas[(i + 1) % state.personas.length] || state.personas[0];
  state.persona = next;
  state.cfg.persona = next.nama;
  setStatus(composerStatus);
  setTitle(`Beot · ${next.nama}`);
}
