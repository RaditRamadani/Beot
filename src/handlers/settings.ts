// Handler perintah utilitas: /status, /cost, /persona, /skill, /theme, /setting, /reload, /init, /ingat, /sessions, /update, /bantu.
import fs from 'node:fs';
import { loadConfig, saveConfig, DEFAULTS, CONFIG_PATH, loadThemeFile } from '../lib/config.js';
import { loadPersonas } from '../lib/persona.js';
import { loadSkills } from '../lib/skills.js';
import { COMMANDS } from '../lib/commands.js';
import { listSessions, readSession } from '../lib/session.js';
import { priceFor, fmtUsd } from '../lib/cost.js';
import { appendMemory, buildInitMemory, projectMemory } from '../lib/memory.js';
import { VERSION } from '../lib/version.js';
import { checkUpdate, isGitInstall, runNpmUpdate } from '../lib/update.js';
import { c, hr, ok, warn, setTheme, themeName, themeNames, registerThemes } from '../ui/theme.js';
import {
  ask, clearLog, setStatus, info as tuiInfo, startLoading, stopLoading, confirmInline, stripEsc, setTodos,
} from '../tui/index.js';
import { state, say, renderBanner, fmtK, contextPct, composerStatus } from '../state.js';
import { applyBaseUrl } from './provider.js';
import type { InfoRow, PermissionMode } from '../types.js';

const THEME_DESC: Record<string, string> = {
  default: 'biru Beot (standar)',
  nord: 'biru dingin, kontras lembut',
  senja: 'amber hangat',
  mono: 'abu-abu netral, minim warna',
  kontras: 'kontras tinggi (biru/kuning)',
};

export async function handleStatus(): Promise<void> {
  const last = state.last;
  const base = (v: string | null) => String(v || '').split('/').pop()?.toLowerCase() || '';
  const body: InfoRow[] = [];
  if (!state.session.requests) {
    body.push({ text: 'request terakhir', right: c.dim('belum ada') });
  } else {
    body.push({ text: 'request terakhir', right: `${fmtK(last.total)} token${last.estimated ? ' (estimasi)' : ''}` });
    if (last.prompt != null || last.completion != null) {
      body.push({ text: 'rincian', right: `${fmtK(last.prompt ?? 0)} prompt + ${fmtK(last.completion ?? 0)} jawaban` });
    }
    body.push({ text: 'konteks', right: `${contextPct(last.total)}%` });
  }
  body.push({ text: 'sesi ini', right: `${state.session.requests} request · ${fmtK(state.session.tokens)} token` });
  body.push({ text: 'riwayat', right: `${state.history.length} pesan` });
  body.push({ text: 'model', right: c.mint(stripEsc(state.cfg.model)) });
  if (state.last.reported) {
    const same = base(state.last.reported) === base(state.cfg.model);
    body.push({ text: 'respons model', right: `${c.mint(stripEsc(state.last.reported))}${same ? '' : c.gold(' ⚠ beda')}` });
  } else {
    body.push({ text: 'respons model', right: '-' });
  }
  body.push({ text: 'timeout stream', right: `${Number(state.cfg.stream_timeout) || 90} dtk` });
  body.push({ text: 'thinking', right: state.cfg.thinking === false ? 'off' : 'on' });
  body.push({ text: 'folder kerja', right: stripEsc(state.cwd) });
  if (state.extraDirs.length) body.push({ text: 'folder izin', right: stripEsc(state.extraDirs.join(', ')) });
  await tuiInfo({ title: 'Status sesi', body });
}

export async function handleCost(): Promise<void> {
  const price = priceFor(state.cfg.model);
  const body: InfoRow[] = [{ text: 'model', right: c.mint(stripEsc(state.cfg.model)) }];
  if (!price) {
    body.push({ text: 'tarif', right: c.dim('tidak ada di tabel') });
    body.push({ text: 'token sesi', right: `${fmtK(state.session.tokens)} · ${state.session.requests} request` });
  } else {
    body.push({ text: 'tarif', right: c.dim(`$${price.input}/1M masuk · $${price.output}/1M keluar`) });
    const last = state.last.cost != null ? c.mint(fmtUsd(state.last.cost)) : c.dim('-');
    body.push({ text: 'request', right: `${last} ${c.dim(`${state.last.prompt ?? 0} masuk · ${state.last.completion ?? 0} keluar`)}` });
    body.push({ text: 'sesi', right: `${c.gold(fmtUsd(state.session.cost))} ${c.dim(`${fmtK(state.session.tokens)} token · ${state.session.requests} request`)}` });
  }
  await tuiInfo({ title: 'Biaya (perkiraan)', body, foot: 'esc / enter tutup · harga publik' });
}

function applyTheme(picked: string): void {
  setTheme(picked);
  state.cfg.theme = picked;
  try { saveConfig(state.cfg); } catch { /* tema tetap dipakai untuk sesi ini */ }
  setStatus(composerStatus);
  say(`${c.dim('tema')} ${c.gold(picked)}`);
  say(`  ${c.kw('const')} ${c.fn('warna')} = ${c.str('"biru"')} ${c.dim('// komentar')} ${c.num('42')}`);
  say(`  ${c.mint('✓')} sukses   ${c.maroon('✗')} gagal   ${c.gold('●')} aktif   ${c.lav('contoh teks')}`);
}

export async function handleTheme(arg: string): Promise<void> {
  const names = themeNames();
  const want = String(arg || '').trim().toLowerCase();
  if (want === 'preview' || want === 'list' || want === 'daftar') {
    say(c.bold(`Tema (${names.length})`));
    for (const t of names) {
      const cur = t === themeName() ? c.gold(' ← aktif') : '';
      say(`  ${c.lav(t.padEnd(10))} ${c.dim(THEME_DESC[t] || 'kustom (themes.json)')}${cur}`);
    }
    return;
  }
  if (want) {
    if (!names.includes(want)) {
      return say(warn(`Tema "${want}" tidak ada. Pilihan: ${names.join(', ')}.`));
    }
    return applyTheme(want);
  }
  const picked = await ask('Pilih tema', {
    select: names.map((t) => ({
      label: t,
      desc: THEME_DESC[t] || 'tema kustom (themes.json)',
      value: t,
      cur: t === themeName(),
    })),
  });
  if (!picked) return say(c.dim('Dibatalkan.'));
  applyTheme(picked);
}

export function showHelp(): void {
  const width = Math.max(40, (process.stdout.columns || 80) - 1);
  const labels = COMMANDS.map(({ cmd, hint }) => `${cmd}${hint ? ` ${hint}` : ''}`);
  const pad = Math.min(28, Math.max(17, ...labels.map((l) => l.length)));
  const room = Math.max(12, width - pad - 4);
  say(hr(width));
  say(c.bold('Perintah'));
  for (let i = 0; i < COMMANDS.length; i++) {
    const { desc } = COMMANDS[i];
    const text = desc.length > room ? `${desc.slice(0, Math.max(1, room - 1))}…` : desc;
    say(`  ${c.peach(labels[i].padEnd(pad))} ${c.dim(text)}`);
  }
  say(hr(width));
}

export async function handlePersona(arg: string): Promise<void> {
  let target = arg;
  if (!target) {
    const chosen = await ask('Pilih persona', {
      select: state.personas.map((p) => ({
        label: p.nama,
        desc: p.deskripsi,
        value: p.nama,
        cur: p.nama === state.persona?.nama,
      })),
    });
    if (!chosen) return;
    target = chosen;
  }
  const chosen = state.personas.find((p) => p.nama === target);
  if (!chosen) return say(warn(`Persona "${target}" tidak ada. Ketik /persona untuk lihat daftar.`));
  state.persona = chosen;
  state.cfg.persona = chosen.nama;
  saveConfig(state.cfg);
  say(ok(`Persona aktif: ${c.lav(chosen.nama)}`));
}

export async function handleSkill(arg: string): Promise<void> {
  const skills = loadSkills(state.cwd, state.projectTrusted);
  let target = arg;
  if (!target) {
    if (!(process.stdin.isTTY && process.stdout.isTTY)) {
      say(c.bold(`Skill (${skills.length})`));
      for (const s of skills) {
        const active = s.nama === state.skill?.nama ? c.gold(' ← aktif') : '';
        say(`  ${c.lav(s.nama)} ${c.dim(`— ${s.deskripsi}`)}${active}`);
      }
      say(c.dim('  tambah: ~/.beot/skills/*.md atau .beot/skills/*.md (proyek)'));
      return;
    }
    const items = [
      { label: '(tanpa skill)', desc: 'matikan skill', value: '__none__', cur: !state.skill },
      ...skills.map((s) => ({
        label: s.nama,
        desc: s.deskripsi,
        value: s.nama,
        cur: s.nama === state.skill?.nama,
      })),
    ];
    const picked = await ask('Pilih skill', { select: items });
    if (!picked) return;
    if (picked === '__none__') {
      state.skill = null;
      return say(ok('Skill dimatikan.'));
    }
    target = picked;
  }
  if (target === 'lepas' || target === 'off' || target === 'none') {
    state.skill = null;
    return say(ok('Skill dimatikan.'));
  }
  const found = skills.find((s) => s.nama === target);
  if (!found) return say(warn(`Skill "${target}" tidak ada. Ketik /skill untuk lihat daftar.`));
  state.skill = found;
  say(ok(`Skill aktif: ${c.lav(found.nama)}`));
}

export function handleReload(): void {
  const prev = { ...state.cfg };
  const saved = loadConfig();
  state.cfg = saved || { ...DEFAULTS };
  state.personas = loadPersonas();
  state.persona = state.personas.find((p) => p.nama === state.cfg.persona) || state.personas[0] || state.persona;
  state.skill = null;
  const skills = loadSkills(state.cwd, state.projectTrusted);
  const changed: string[] = [];
  if (prev.base_url !== state.cfg.base_url) changed.push(`base_url → ${state.cfg.base_url}`);
  if (prev.model !== state.cfg.model) changed.push(`model → ${state.cfg.model}`);
  if (prev.api_key !== state.cfg.api_key) changed.push(`api_key → ${state.cfg.api_key ? 'terisi' : 'kosong'}`);
  if (prev.persona !== state.cfg.persona) changed.push(`persona → ${state.cfg.persona}`);
  say(ok(changed.length ? `Config dimuat ulang: ${changed.join(' · ')}` : 'Config dimuat ulang (tidak ada perubahan).'));
  const custom = loadThemeFile();
  const reg = custom ? registerThemes(custom) : { added: 0, skipped: 0 };
  setTheme(state.cfg.theme || 'default');
  setStatus(composerStatus);
  say(c.dim(`${state.personas.length} persona · ${skills.length} skill · ${themeNames().length} tema${reg.added ? ` (+${reg.added} kustom)` : ''}${reg.skipped ? ` · ${reg.skipped} tema dilewati` : ''}`));
}

export async function handleSetting(): Promise<void> {
  const mask = state.cfg.api_key
    ? `${state.cfg.api_key.slice(0, 6)}…${state.cfg.api_key.slice(-4)}`
    : '(kosong)';
  say(c.bold('Pengaturan'));
  say(`  ${c.dim('base_url')} ${c.mint(stripEsc(state.cfg.base_url))}`);
  say(`  ${c.dim('model')}    ${c.mint(stripEsc(state.cfg.model))}`);
  say(`  ${c.dim('api_key')}  ${state.cfg.api_key ? c.mint(mask) : c.dim('(kosong)')}`);
  say(`  ${c.dim('persona')}  ${c.lav(state.cfg.persona)}`);
  say(`  ${c.dim('timeout')}  ${c.mint(`${Number(state.cfg.stream_timeout) || 90} dtk`)}`);
  say(`  ${c.dim('tulis')}    ${c.mint(state.cfg.write_confirm === false ? 'langsung' : 'konfirmasi')}`);
  say(`  ${c.dim('path luar')} ${c.mint(state.cfg.external === 'trust' ? 'izin otomatis' : 'tanya')}`);
  say(`  ${c.dim('file')}     ${c.dim(CONFIG_PATH)}`);
  say('');

  const pilih = await ask('Ubah apa', {
    select: [
      { label: 'base_url', desc: 'endpoint provider', value: 'base_url' },
      { label: 'model', desc: 'nama model / combo', value: 'model' },
      { label: 'API key', desc: 'ganti kunci', value: 'api_key' },
      { label: 'persona', desc: 'ganti karakter bot', value: 'persona' },
      { label: 'timeout stream', desc: 'detik diam sebelum ulang (default 90)', value: 'stream_timeout' },
      { label: 'konfirmasi tulis', desc: state.cfg.write_confirm === false ? 'sekarang: langsung simpan' : 'sekarang: tanya dulu', value: 'write_confirm' },
      { label: 'izin path luar', desc: state.cfg.external === 'trust' ? 'sekarang: izin otomatis' : 'sekarang: tanya dulu', value: 'external' },
      { label: 'izin shell', desc: state.cfg.shell === 'allow' ? 'sekarang: jalankan otomatis' : state.cfg.shell === 'deny' ? 'sekarang: dimatikan' : 'sekarang: tanya dulu', value: 'shell' },
      { label: 'izin web', desc: state.cfg.web === 'allow' ? 'sekarang: unduh otomatis' : state.cfg.web === 'deny' ? 'sekarang: dimatikan' : 'sekarang: tanya dulu', value: 'web' },
      { label: 'cek update', desc: state.cfg.update_check === false ? 'sekarang: nonaktif' : 'sekarang: aktif (1×/hari)', value: 'update_check' },
      { label: 'Buka file config', desc: 'edit manual di editor', value: 'file' },
    ],
  });
  if (!pilih) return;

  if (pilih === 'file') {
    const { spawn } = await import('node:child_process');
    const editor: [string, string[]] = process.platform === 'win32'
      ? ['notepad.exe', [CONFIG_PATH]]
      : process.platform === 'darwin'
        ? ['open', ['-t', CONFIG_PATH]]
        : [process.env.VISUAL || process.env.EDITOR || 'xdg-open', [CONFIG_PATH]];
    try {
      const child = spawn(editor[0], editor[1], { detached: true, stdio: 'ignore' });
      child.on('error', (err) => say(warn(`Gagal membuka editor (${editor[0]}): ${err.message}. Edit manual: ${CONFIG_PATH}`)));
      child.unref();
      return say(c.dim(`Config dibuka di ${editor[0]}. Pakai /reload setelah save.`));
    } catch (err) {
      return say(warn(`Gagal membuka editor: ${err instanceof Error ? err.message : String(err)}. Edit manual: ${CONFIG_PATH}`));
    }
  }

  if (pilih === 'persona') {
    const answer = await ask('Pilih persona', {
      select: state.personas.map((p) => ({
        label: p.nama,
        desc: p.deskripsi,
        value: p.nama,
        cur: p.nama === state.persona?.nama,
      })),
    });
    if (!answer) return;
    const chosen = state.personas.find((p) => p.nama === answer);
    if (!chosen) return say(warn(`Persona "${answer}" tidak ada.`));
    state.persona = chosen;
    state.cfg.persona = chosen.nama;
    saveConfig(state.cfg);
    return say(ok(`Persona aktif: ${c.lav(chosen.nama)}`));
  }

  if (pilih === 'write_confirm') {
    const answer = await ask('Konfirmasi sebelum menulis?', {
      select: [
        { label: 'Tanya dulu', desc: 'muncul ? Simpan <nama>? · enter=ya · esc=batal', value: 'yes' },
        { label: 'Langsung simpan', desc: 'tanpa prompt, diff tetap tampil', value: 'no' },
      ],
    });
    if (!answer) return;
    state.cfg.write_confirm = answer === 'yes';
    saveConfig(state.cfg);
    return say(ok(state.cfg.write_confirm ? 'Konfirmasi tulis: tanya dulu' : 'Konfirmasi tulis: langsung simpan'));
  }

  if (pilih === 'external') {
    const answer = await ask('Akses path di luar folder?', {
      select: [
        { label: 'Tanya dulu', desc: 'modal Izinkan akses? per path', value: 'no' },
        { label: 'Izin otomatis', desc: 'langsung izinkan tanpa modal', value: 'yes' },
      ],
    });
    if (!answer) return;
    state.cfg.external = answer === 'yes' ? 'trust' : 'ask';
    saveConfig(state.cfg);
    return say(ok(`Path luar: ${state.cfg.external === 'trust' ? 'izin otomatis' : 'tanya dulu'}`));
  }

  if (pilih === 'shell') {
    const answer = await ask('Jalankan perintah shell?', {
      select: [
        { label: 'Tanya dulu', desc: 'y/n setiap perintah', value: 'ask' },
        { label: 'Izinkan otomatis', desc: 'langsung jalan (daftar tolak-keras tetap berlaku)', value: 'allow' },
        { label: 'Matikan', desc: 'tool bash tidak dikirim ke model', value: 'deny' },
      ],
    });
    if (!answer) return;
    state.cfg.shell = answer as PermissionMode;
    saveConfig(state.cfg);
    return say(ok(`Shell: ${answer}`));
  }

  if (pilih === 'web') {
    const answer = await ask('Unduh halaman web?', {
      select: [
        { label: 'Tanya dulu', desc: 'y/n setiap URL', value: 'ask' },
        { label: 'Izinkan otomatis', desc: 'hanya URL publik (localhost/privat diblokir)', value: 'allow' },
        { label: 'Matikan', desc: 'tool web_fetch tidak dikirim ke model', value: 'deny' },
      ],
    });
    if (!answer) return;
    state.cfg.web = answer as PermissionMode;
    saveConfig(state.cfg);
    return say(ok(`Web: ${answer}`));
  }

  if (pilih === 'update_check') {
    const answer = await ask('Cek update otomatis?', {
      select: [
        { label: 'Aktif', desc: 'cek versi 1×/hari (tanpa data pribadi)', value: 'yes' },
        { label: 'Nonaktif', desc: 'hanya cek saat /update', value: 'no' },
      ],
    });
    if (!answer) return;
    state.cfg.update_check = answer === 'yes';
    saveConfig(state.cfg);
    return say(ok(`Cek update: ${state.cfg.update_check ? 'aktif' : 'nonaktif'}`));
  }

  if (pilih === 'stream_timeout') {
    const answer = await ask('Timeout stream (detik)', {
      text: {
        label: 'Detik >',
        desc: ['Diam berapa lama sebelum request diulang. 30–300 dtk.'],
        value: String(Number(state.cfg.stream_timeout) || 90),
        validate: (v) => {
          const n = Number(v);
          return Number.isFinite(n) && n >= 5 && n <= 600 ? '' : 'Isi angka 5–600';
        },
      },
    });
    if (answer === null) return say(c.dim('Dibatalkan.'));
    state.cfg.stream_timeout = Number(answer);
    saveConfig(state.cfg);
    return say(ok(`Timeout stream: ${c.mint(`${state.cfg.stream_timeout} dtk`)}`));
  }

  if (pilih === 'base_url') {
    const ans = await ask('base_url', {
      text: {
        label: 'URL >',
        desc: ['Endpoint OpenAI-compatible, mis. http://localhost:11434/v1'],
        value: state.cfg.base_url,
        validate: (v) => (/^https?:\/\/\S+$/i.test(v.trim()) ? '' : 'Harus diawali http:// atau https://'),
      },
    });
    if (ans === null) return say(c.dim('Dibatalkan.'));
    applyBaseUrl(ans.trim());
    return say(ok(`base_url → ${c.mint(stripEsc(state.cfg.base_url))}`));
  }

  if (pilih === 'model' || pilih === 'api_key') {
    const labels: Record<'model' | 'api_key', string> = { model: 'model', api_key: 'API key' };
    const secret = pilih === 'api_key';
    const tips: Record<'model' | 'api_key', string[]> = {
      model: ['Nama model atau combo persis seperti yang didukung provider.'],
      api_key: [`Disimpan lokal di ${CONFIG_PATH}, hanya dikirim ke provider.`],
    };
    const ans = await ask(labels[pilih], {
      text: {
        label: `${secret ? 'Key' : 'Nilai'} >`,
        secret,
        desc: tips[pilih],
        value: secret ? '' : state.cfg[pilih],
        validate: (v) => (v.trim() ? '' : 'Tidak boleh kosong'),
      },
    });
    if (ans === null) return say(c.dim('Dibatalkan.'));
    const value = ans.trim();
    if (!value) return say(warn('Kosong — tidak diubah.'));
    state.cfg[pilih] = value;
    saveConfig(state.cfg);
    say(ok(`${labels[pilih]} → ${secret ? c.mint('***') : c.mint(value)}`));
  }
}

export function handleInit(arg: string): void {
  const file = projectMemory(state.cwd);
  if (fs.existsSync(file) && arg !== '--force') {
    return say(warn('BEOT.md sudah ada. Pakai /init --force untuk menimpa, atau edit langsung.'));
  }
  const text = buildInitMemory(state.cwd);
  fs.writeFileSync(file, text);
  const lines = text.split('\n').filter((l) => l.trim() && !l.startsWith('#')).length;
  say(ok(`Memori proyek dibuat: BEOT.md (${lines} baris)`));
  say(c.dim('  Edit file itu untuk menambah aturan; otomatis dibaca tiap request.'));
}

export function handleIngat(arg: string): void {
  const global = /^--global(\s|$)/i.test(arg);
  const text = arg.replace(/^--global\s*/i, '').trim();
  if (!text) return say(warn('Pakai: /ingat [--global] <fakta singkat>. Contoh: /ingat tes pakai npm test'));
  try {
    const res = appendMemory(text, { cwd: state.cwd, global });
    if (res.added) return say(ok(`Diingat (${global ? 'global' : 'proyek'}): ${text}`));
    return say(c.dim('Sudah ada di BEOT.md.'));
  } catch (err) {
    return say(warn(err instanceof Error ? err.message : String(err)));
  }
}

export async function handleUpdate(): Promise<void> {
  startLoading('Memeriksa update');
  let u = null;
  try { u = await checkUpdate({ force: true }); } finally { stopLoading(); }
  if (!u) return say(warn('Tidak bisa memeriksa update. Cek jaringan lalu coba lagi.'));
  if (!u.available) return say(ok(`Sudah versi terbaru (v${VERSION}).`));
  if (isGitInstall()) {
    say(`  ${c.dim('Instalasi dari git. Jalankan sendiri:')}`);
    say(`  ${c.gold('git pull && npm install')}`);
    return;
  }
  const yes = await confirmInline(`Pasang beot v${u.latest} sekarang? (npm i -g)`);
  if (!yes) return say(c.dim('Dibatalkan.'));
  startLoading('Memasang');
  try {
    await runNpmUpdate();
    stopLoading();
    state.updateLatest = null;
    say(ok(`Terpasang v${u.latest}. Tutup lalu jalankan ulang \`beot\`.`));
  } catch (err) {
    stopLoading();
    say(warn(`Gagal memasang: ${err instanceof Error ? err.message : String(err)}`));
    say(c.dim('Coba manual: npm i -g @beot/cli@latest'));
  }
}

export async function handleSessions(): Promise<void> {
  const rows = listSessions(state.cwd, 10);
  if (!rows.length) return say(c.dim('Belum ada sesi tersimpan untuk folder ini.'));
  const items = rows.map((r) => ({
    label: r.name,
    desc: `${r.meta?.model || '?'} · ${new Date(r.meta?.at || 0).toLocaleString('id-ID')}`,
    value: r.file,
  }));
  const pick = await ask('Lanjutkan sesi', { select: items });
  if (!pick) return;
  state.history = readSession(pick).history.slice(-40);
  state.sessionFile = pick;
  state.tokens = 0;
  setTodos([]);
  clearLog();
  renderBanner();
  say(ok(`Sesi dimuat · ${state.history.length} pesan`));
}
