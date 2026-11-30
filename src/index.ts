// Entry point CLI Beot: arg parsing, inisialisasi startup, dan REPL utama.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig, DEFAULTS, isLocal, migrateLegacy, loadThemeFile } from './lib/config.js';
import { loadPersonas } from './lib/persona.js';
import { ensureBundledSkills } from './lib/skills.js';
import { COMMANDS } from './lib/commands.js';
import { readSession, latestSession, pruneSessions } from './lib/session.js';
import { readMemoryFiles } from './lib/memory.js';
import { VERSION } from './lib/version.js';
import { checkUpdate } from './lib/update.js';
import { c, userPrompt, ok, warn, setTheme, registerThemes, setPlain } from './ui/theme.js';
import {
  ask, clearLog, init as tuiInit, setStatus, setSplashNote, isSplash, shutdown, setTitle, takeAttachment, setTodos,
} from './tui/index.js';
import { state, say, splashActive, renderBanner, composerStatus, cyclePersona } from './state.js';
import { registerFileSuggest, syncProjectTrust, handleFiles, handleCd, handleAddDir, handleTugas } from './handlers/navigation.js';
import { getLiveModels, handleKey, handleModel } from './handlers/provider.js';
import {
  handleStatus, handleCost, handleTheme, showHelp, handlePersona, handleSkill, handleReload,
  handleSetting, handleInit, handleIngat, handleUpdate, handleSessions,
} from './handlers/settings.js';
import { chat, compactHistory, runHeadless } from './agent.js';

interface ParsedArgs {
  dir: string | null;
  cont: boolean;
  resume: boolean;
  help: boolean;
  version: boolean;
  prompt: string | null;
  format: string;
  unknown: string[];
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { dir: null, cont: false, resume: false, help: false, version: false, prompt: null, format: 'text', unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--version' || a === '-v') out.version = true;
    else if (a === '--continue') out.cont = true;
    else if (a === '--resume') out.resume = true;
    else if (a === '-p' || a === '--print') out.prompt = argv[++i] ?? '';
    else if (a === '--output-format') out.format = argv[++i] || '';
    else if (a.startsWith('--output-format=')) out.format = a.slice(16);
    else if (a.startsWith('-')) out.unknown.push(a);
    else if (!out.dir) out.dir = a;
  }
  return out;
}

function printUsage(): void {
  process.stdout.write([
    'beot — chat AI di terminal (BYOK, nol server)',
    '',
    'Pakai:',
    '  beot [folder]             mulai di folder itu',
    '  beot --continue           lanjut sesi terakhir di folder ini',
    '  beot --resume             pilih sesi tersimpan',
    '  beot -p "<prompt>"        mode non-interaktif: jawab lalu keluar',
    '  beot -p "<prompt>" --output-format json',
    '  beot --version            cetak versi',
    '  beot --help               bantuan ini',
    '',
    'Headless hanya mengizinkan tool baca (tulis/shell/web butuh izin → ditolak).',
    'Di dalam app: / untuk menu, Shift+Tab ganti persona, Esc hentikan jawaban.',
    '',
  ].join('\n'));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.unknown.length) {
    process.stderr.write(`beot: flag tidak dikenal: ${args.unknown.join(', ')}. Lihat beot --help.\n`);
    process.exitCode = 2;
    return;
  }
  if (!['text', 'json'].includes(args.format)) {
    process.stderr.write('beot: --output-format harus "text" atau "json".\n');
    process.exitCode = 2;
    return;
  }
  if (args.version) {
    process.stdout.write(`beot ${VERSION}\n`);
    return;
  }
  if (args.help) {
    printUsage();
    return;
  }

  setPlain(!(process.stdin.isTTY && process.stdout.isTTY));
  state.headless = args.prompt != null;
  state.silent = state.headless;
  tuiInit();
  const migrated = migrateLegacy();
  registerFileSuggest();

  if (args.dir) {
    const target = path.resolve(args.dir);
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) state.cwd = target;
    else say(warn(`Folder tidak ditemukan: ${target} (pakai folder sekarang).`));
  }

  ensureBundledSkills();
  state.personas = loadPersonas();
  if (!state.personas.length) {
    say(warn('Folder personas/ kosong atau rusak. Pakai prompt bawaan.'));
    state.persona = { nama: 'default', system_prompt: 'Kamu asisten yang membantu.', suhu: 0.7 };
  }

  const saved = loadConfig();
  state.cfg = saved || { ...DEFAULTS };
  setTheme('default');
  const customThemes = loadThemeFile();
  if (customThemes) registerThemes(customThemes);
  setTheme(state.cfg.theme || 'default');

  state.persona = state.personas.find((p) => p.nama === state.cfg.persona) || state.personas[0] || state.persona;
  if (state.persona) state.cfg.persona = state.persona.nama;
  setTitle(`Beot · ${state.persona?.nama || 'build'}`);
  if (!state.headless) getLiveModels().catch(() => {});
  pruneSessions();

  if (!state.headless && (args.cont || args.resume)) {
    const last = latestSession(state.cwd);
    if (last) {
      state.history = readSession(last.file).history.slice(-40);
      state.sessionFile = last.file;
    }
  }

  const { projectSkills, hasProjectMemory } = await syncProjectTrust({ restoreSplash: true });

  const notes: string[] = [];
  if (state.sessionFile) notes.push(`↺ lanjut sesi · ${state.history.length} pesan`);
  if (state.projectTrusted) {
    if (projectSkills.length) notes.push(`skill proyek: ${projectSkills.length} dari .beot/skills`);
    const mem = readMemoryFiles(state.cwd, true);
    if (mem.length) {
      const total = mem.reduce((n, m) => n + m.text.split('\n').filter((l) => l.trim()).length, 0);
      notes.push(`memori: ${mem.map((m) => m.label).join(' + ')} (${total} baris)`);
    }
  } else if (projectSkills.length || hasProjectMemory) {
    notes.push('memori repo diabaikan (belum diizinkan) — /reload setelah ubah config');
  }
  if (migrated) notes.push('✓ data lama dipindah: ~/.byok-chat → ~/.beot');
  if (!state.cfg.api_key && !isLocal(state.cfg.base_url)) {
    notes.push('API key belum ada — isi lewat /key kapan saja.');
  }

  if (splashActive()) {
    setSplashNote(notes.join('\n'));
  } else {
    say('');
    renderBanner();
    for (const n of notes) say(c.dim(`  ${n}`));
    say('');
  }

  if (!state.headless && process.stdin.isTTY && process.stdout.isTTY && state.cfg.update_check !== false) {
    checkUpdate().then((u) => {
      if (!u?.available) return;
      state.updateLatest = u.latest;
      const line = `/update untuk memasang v${u.latest}`;
      if (isSplash()) setSplashNote([...notes, line].join('\n'));
      else say(c.dim(`  ${line}`));
    }).catch(() => {});
  }

  setStatus(composerStatus);
  if (state.headless) {
    await runHeadless(args.prompt || '', args.format);
    return;
  }
  if (args.resume && process.stdin.isTTY) await handleSessions();

  for (;;) {
    const answer = await ask(userPrompt(), { menu: COMMANDS, onShiftTab: cyclePersona });
    const attachment = takeAttachment();
    if (answer === null) break;
    const line = answer.trim();
    if (!line && !attachment) continue;
    if (line === '/exit' || line === '/quit') break;

    const [cmd, ...rest] = line.split(' ');
    const arg = rest.join(' ').trim();

    if (line.startsWith('/')) {
      switch (cmd) {
        case '/persona': await handlePersona(arg); break;
        case '/skill': await handleSkill(arg); break;
        case '/files': await handleFiles(); break;
        case '/tugas': await handleTugas(arg); break;
        case '/cd': await handleCd(arg); break;
        case '/add-dir': handleAddDir(arg); break;
        case '/key': await handleKey(); break;
        case '/model': await handleModel(arg); break;
        case '/clear':
          state.history = [];
          state.file = null;
          state.tokens = 0;
          state.sessionFile = null;
          setTodos([]);
          clearLog();
          say('');
          renderBanner();
          say(ok('Riwayat dan file dibersihkan.'));
          break;
        case '/reload': handleReload(); break;
        case '/compact': await compactHistory(); break;
        case '/sessions': await handleSessions(); break;
        case '/update': await handleUpdate(); break;
        case '/init': handleInit(arg); break;
        case '/ingat': handleIngat(arg); break;
        case '/setting': await handleSetting(); break;
        case '/status': await handleStatus(); break;
        case '/cost': await handleCost(); break;
        case '/theme': await handleTheme(arg); break;
        case '/thinking':
          state.cfg.thinking = state.cfg.thinking === false;
          saveConfig(state.cfg);
          say(ok(`Thinking ${state.cfg.thinking === false ? 'off' : 'on'}.`));
          break;
        case '/thought':
          say(warn('Sudah diganti: klik baris `✻ thought` di transkrip untuk buka/tutup isi.'));
          break;
        case '/bantu': showHelp(); break;
        default: say(warn(`Perintah "${cmd}" tidak dikenal. Ketik /bantu.`));
      }
      continue;
    }

    await chat(line, attachment);
  }

  shutdown(c.dim('Sampai jumpa.'));
  if (process.stdout.isTTY) process.exit(0);
}

process.on('SIGINT', () => {
  shutdown(c.dim('Keluar.'));
  process.exit(0);
});

main().catch((err: unknown) => {
  shutdown(warn(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
