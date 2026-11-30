// Handler provider, model, API key (/key, /model) dan pesan error provider ramah.
import { saveConfig, isLocal, CONFIG_PATH, hostChanged } from '../lib/config.js';
import { PROVIDERS, findProvider, fetchModels, mergeModels } from '../lib/providers.js';
import { c, ok, warn } from '../ui/theme.js';
import { ask, stripEsc } from '../tui/index.js';
import { state, say } from '../state.js';
import type { ProviderInfo } from '../types.js';

interface ProviderError extends Error {
  code?: string;
  status?: number;
  html?: boolean;
}

export function printError(err: ProviderError): string {
  if (err.code === 'CONN_LOST') {
    return warn('Koneksi ke provider terputus di tengah jawaban (bukan dari Beot). Coba lagi, naikkan timeout di /setting, atau ganti model lewat /model.');
  }
  if (err.status === 401) return warn('Key ditolak provider (401). Ketik /key untuk ganti.');
  if (err.status === 429) return warn('Kuota/limit provider penuh (429). Tunggu sebentar atau ganti model dengan /model.');
  if (err.status === 404) return warn('Model atau base_url tidak ditemukan (404). Cek /model.');
  if (err.status === 524) {
    return warn('Gateway timeout (524): server provider terlalu lama merespons. Coba lagi atau ganti model.');
  }
  if (err.status && [502, 503].includes(err.status)) {
    return warn(`Provider sedang tidak tersedia (${err.status}). Coba lagi sebentar atau cek endpoint.`);
  }
  if (err.status && [520, 521, 522, 523].includes(err.status)) {
    return warn(`Gateway error (${err.status}): origin provider tidak merespons dengan benar. Cek base_url.`);
  }
  const msg = stripEsc(err.message || String(err));
  if (err.html || /<!DOCTYPE|<html/i.test(msg)) {
    return warn(`Provider mengembalikan halaman HTML (HTTP ${err.status || '?'}) — kemungkinan gateway/proxy. Cek base_url.`);
  }
  if (err.status === 400 && /image|vision|multimodal/i.test(msg)) {
    return warn('Model ini tampaknya tidak mendukung gambar. Ganti ke model vision lewat /model.');
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED/i.test(msg)) {
    return warn(`Tidak bisa menghubungi provider. Cek internet atau base_url. (${msg.slice(0, 120)})`);
  }
  return warn(msg.slice(0, 300));
}

export async function chooseProvider(): Promise<ProviderInfo | null> {
  const current = findProvider(state.cfg.base_url);
  const id = await ask('Pilih asal API key', {
    select: PROVIDERS.map((p) => ({ label: p.nama, desc: p.catatan, value: p.id, cur: current?.id === p.id })),
  });
  return id ? PROVIDERS.find((p) => p.id === id) || null : null;
}

// Daftar model live dari provider (GET /models), cache 60 dtk per base_url.
export async function getLiveModels(force = false): Promise<string[]> {
  const cfg = state.cfg;
  const { url, time, models } = state.liveModels;
  if (!force && url === cfg.base_url && Date.now() - time < 60_000) return models;
  if (!cfg.api_key && !isLocal(cfg.base_url)) return [];
  let got: string[] = [];
  try {
    got = (await fetchModels(cfg.base_url, cfg.api_key)) || [];
  } catch {
    got = url === cfg.base_url ? models : [];
  }
  state.liveModels = { url: cfg.base_url, time: Date.now(), models: got };
  return got;
}

export async function chooseModel(provider: { nama: string; models: string[] }): Promise<string | null> {
  const live = await getLiveModels().catch(() => []);
  const models = mergeModels(state.cfg.model, live, provider.models);
  if (!models.filter((m) => m !== state.cfg.model).length) {
    return (await ask('Nama model', {
      text: {
        label: 'Model >',
        desc: ['Ketik nama model persis seperti yang didukung provider.'],
        validate: (v) => (v.trim() ? '' : 'Nama model tidak boleh kosong'),
      },
    }))?.trim() || null;
  }
  const judul = `Pilih model ${provider.nama.replace(/\s*\(.*\)$/, '')}${live.length ? ` (${live.length} dari provider)` : ''}`;
  const items = models.map((m) => ({
    label: m,
    value: m,
    desc: m === state.cfg.model ? 'aktif' : '',
    cur: m === state.cfg.model,
  }));
  items.push({ label: 'Ketik model sendiri…', desc: 'model yang tidak ada di daftar', value: '__custom__', cur: false });
  const picked = await ask(judul, { select: items });
  if (!picked) return null;
  if (picked !== '__custom__') return picked;
  return (await ask('Nama model', {
    text: {
      label: 'Model >',
      desc: ['Ketik nama model persis seperti yang didukung provider.'],
      validate: (v) => (v.trim() ? '' : 'Nama model tidak boleh kosong'),
    },
  }))?.trim() || null;
}

export function applyBaseUrl(url: string): boolean {
  const old = state.cfg.base_url;
  state.cfg.base_url = url;
  let cleared = false;
  if (state.cfg.api_key && hostChanged(old, url)) {
    state.cfg.api_key = '';
    cleared = true;
  }
  saveConfig(state.cfg);
  if (cleared) say(warn('Host berubah — API key lama dihapus. Isi lagi lewat /key.'));
  return cleared;
}

export async function handleKey(): Promise<void> {
  const provider = await chooseProvider();
  if (!provider) return say(c.dim('Dibatalkan.'));

  let baseUrl = provider.base_url;
  if (provider.id === 'custom') {
    const ans = await ask('base_url', {
      text: {
        label: 'URL >',
        value: baseUrl,
        desc: ['Endpoint OpenAI-compatible. Contoh: http://localhost:11434/v1'],
        validate: (v) => (v.trim() ? '' : 'base_url tidak boleh kosong'),
      },
    });
    if (ans === null) return say(c.dim('Dibatalkan.'));
    baseUrl = ans.trim();
    if (!baseUrl) return say(warn('base_url kosong — dibatalkan.'));
  }

  let apiKey = '';
  if (provider.keyless) {
    say(c.dim(`${provider.nama} tidak butuh API key.`));
  } else {
    const short = provider.nama.replace(/\s*\(.*\)$/, '');
    const desc: string[] = [];
    if (provider.id === 'gemini') {
      desc.push('Tempel key-mu di sini. Belum punya? Ambil gratis di aistudio.google.com → Get API key.');
    } else {
      desc.push(`Tempel API key ${short} di sini.`);
    }
    desc.push(`Disimpan lokal di ${CONFIG_PATH}, hanya dikirim ke API ${short}.`);
    const ans = await ask(`API key ${short}`, {
      text: {
        label: 'Key >',
        secret: true,
        desc,
        validate: provider.id === 'custom'
          ? null
          : (v) => (v.trim().length >= 8 ? '' : 'Key kependekan, coba tempel lagi'),
      },
    });
    if (ans === null) return say(c.dim('Dibatalkan.'));
    apiKey = ans.trim();
    if (!apiKey && provider.id !== 'custom') {
      return say(warn('Key kosong — provider tidak diubah.'));
    }
  }

  const model = await chooseModel(provider);
  if (!model) return say(warn('Model tidak dipilih — provider tidak diubah.'));

  state.cfg.base_url = baseUrl;
  state.cfg.api_key = apiKey;
  state.cfg.model = model;
  saveConfig(state.cfg);
  getLiveModels(true).catch(() => {});
  say(ok(`Provider: ${c.lav(provider.nama)} · model: ${c.mint(stripEsc(model))}`));
  say(c.dim(`Key/base_url disimpan di ${CONFIG_PATH}`));
  if (!apiKey && !isLocal(baseUrl)) {
    say(warn('Belum ada key — chat akan menunggu sampai /key.'));
  }
}

export async function handleModel(arg: string): Promise<void> {
  if (!arg) {
    say(`${c.dim('model')}    ${c.mint(stripEsc(state.cfg.model))}`);
    say(`${c.dim('base_url')} ${c.dim(state.cfg.base_url)}`);
    const provider = findProvider(state.cfg.base_url)
      || { nama: 'Custom', base_url: state.cfg.base_url, models: [] };
    const model = await chooseModel(provider);
    if (!model) return;
    state.cfg.model = model;
    saveConfig(state.cfg);
    return say(ok(`Model: ${c.mint(stripEsc(model))}`));
  }
  if (arg === 'base' || arg.startsWith('base ')) {
    const url = arg.slice(4).trim();
    if (!url) return say(warn('Pakai: /model base <url>. Contoh: /model base http://localhost:11434/v1'));
    if (!/^https?:\/\/\S+$/i.test(url)) return say(warn('base_url harus diawali http:// atau https://'));
    applyBaseUrl(url);
    return say(ok(`base_url: ${state.cfg.base_url}`));
  }
  state.cfg.model = arg;
  saveConfig(state.cfg);
  say(ok(`Model: ${c.mint(stripEsc(arg))}`));
}
