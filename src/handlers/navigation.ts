// Handler navigasi folder, pembacaan berkas (/files, /cd, /add-dir, /tugas), trust repo & saran @file.
import fs from 'node:fs';
import path from 'node:path';
import { saveConfig, SKILLS_DIR } from '../lib/config.js';
import { loadSkillsFrom } from '../lib/skills.js';
import { readDoc } from '../lib/readfile.js';
import { c, ok, warn } from '../ui/theme.js';
import { ask, setStatus, setSplash, setFileSuggest, stripEsc } from '../tui/index.js';
import { state, say, composerStatus } from '../state.js';
import type { SelectItem, Skill } from '../types.js';

let fileCache: { at: number; items: string[] } = { at: 0, items: [] };

export function resetFileCache(): void {
  fileCache = { at: 0, items: [] };
}

export function cleanPath(arg: string): string {
  return String(arg || '').replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1').trim();
}

export function fileListCached(): string[] {
  if (Date.now() - fileCache.at < 10_000 && fileCache.items.length) return fileCache.items;
  const items: string[] = [];
  const walk = (dir: string) => {
    if (items.length >= 1200) return;
    let ents: fs.Dirent[];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (items.length >= 1200) break;
      if (e.isDirectory()) {
        if (['.git', 'node_modules'].includes(e.name) || e.name.startsWith('.')) continue;
        walk(path.join(dir, e.name));
      } else if (e.isFile()) {
        items.push(path.relative(state.cwd, path.join(dir, e.name)).split(path.sep).join('/'));
      }
    }
  };
  walk(state.cwd);
  fileCache = { at: Date.now(), items };
  return items;
}

export function registerFileSuggest(): void {
  setFileSuggest((token) => {
    const q = String(token || '').toLowerCase();
    const all = fileListCached();
    const hit = q ? all.filter((p) => p.toLowerCase().includes(q)) : all;
    return hit.slice(0, 40).map((p): SelectItem => ({ cmd: p, desc: '' }));
  });
}

export async function syncProjectTrust({ restoreSplash = false } = {}): Promise<{ projectSkills: Skill[]; hasProjectMemory: boolean }> {
  const projectSkillDir = path.join(state.cwd, '.beot', 'skills');
  const sameDir = (a: string, b: string) => (process.platform === 'win32'
    ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
    : path.resolve(a) === path.resolve(b));
  const projectSkills = sameDir(projectSkillDir, SKILLS_DIR) ? [] : loadSkillsFrom(projectSkillDir);
  const hasProjectMemory = fs.existsSync(path.join(state.cwd, 'BEOT.md'));

  state.projectTrusted = true;
  if (projectSkills.length || hasProjectMemory) {
    const saved = state.cfg.project_trust?.[state.cwd];
    if (saved === 'yes') state.projectTrusted = true;
    else if (saved === 'no') state.projectTrusted = false;
    else if (state.headless || !(process.stdin.isTTY && process.stdout.isTTY)) state.projectTrusted = false;
    else {
      const parts = [projectSkills.length ? `${projectSkills.length} skill` : null, hasProjectMemory ? 'BEOT.md' : null]
        .filter(Boolean).join(' + ');
      const ans = await ask('Muat memori proyek?', {
        select: [
          { label: 'Muat', desc: `${parts} dari folder ini`, value: 'yes' },
          { label: 'Jangan', desc: 'abaikan sampai kamu ubah config', value: 'no' },
        ],
      });
      state.projectTrusted = ans === 'yes';
      state.cfg.project_trust = state.cfg.project_trust || {};
      state.cfg.project_trust[state.cwd] = state.projectTrusted ? 'yes' : 'no';
      saveConfig(state.cfg);
      if (restoreSplash) setSplash(true);
    }
  }
  return { projectSkills, hasProjectMemory };
}

export async function handleFiles(): Promise<void> {
  let root = state.cwd;
  let dir = root;
  for (;;) {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      return say(warn(`Tidak bisa membaca folder: ${err instanceof Error ? err.message : String(err)}`));
    }
    entries = entries
      .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
      .sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name))
      .slice(0, 300);
    const items: SelectItem[] = [{ label: '📂 Ketik lokasi…', desc: 'buka folder / file dari path bebas', value: 'goto' }];
    if (dir !== root) items.push({ label: '..', desc: 'naik folder', value: '..' });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        items.push({ label: `📁 ${e.name}`, desc: 'folder', value: `dir:${e.name}` });
      } else {
        let size = '';
        try { size = `${Math.max(1, Math.round((await fs.promises.stat(full)).size / 1024))} kB`; } catch { /* abaikan */ }
        items.push({ label: `📄 ${e.name}`, desc: size, value: `file:${e.name}` });
      }
    }
    if (!items.length) items.push({ label: '(kosong)', desc: '', value: 'none' });
    const picked = await ask(`File · ${dir}`, { select: items });
    if (!picked || picked === 'none') return;
    if (picked === 'goto') {
      const input = await ask('Lokasi file / folder', {
        text: {
          label: 'Path >',
          desc: ['Path absolut (D:\\folder\\file.html) atau relatif ke folder kerja.'],
          validate: (v) => (v.trim() ? '' : 'Path tidak boleh kosong'),
        },
      });
      if (!input) continue;
      const target = path.resolve(state.cwd, input.replace(/^"|"$/g, '').trim());
      try {
        const st = await fs.promises.stat(target);
        if (st.isDirectory()) {
          root = target;
          dir = target;
          continue;
        }
        const doc = await readDoc(target);
        state.file = doc;
        say(ok(`📄 ${doc.nama} — ${(doc.bytes / 1024).toFixed(1)} kB, ${doc.kind}${doc.truncated ? c.maroon(' (dipotong)') : ''}`));
        return;
      } catch (err) {
        say(warn(err instanceof Error ? err.message : String(err)));
        continue;
      }
    }
    if (picked === '..') {
      dir = path.dirname(dir);
      continue;
    }
    if (picked.startsWith('dir:')) {
      dir = path.join(dir, picked.slice(4));
      continue;
    }
    const file = path.join(dir, picked.slice(5));
    try {
      const doc = await readDoc(file);
      state.file = doc;
      const size = `${(doc.bytes / 1024).toFixed(1)} kB`;
      say(ok(`📄 ${doc.nama} — ${size}, ${doc.kind}${doc.truncated ? c.maroon(' (dipotong)') : ''}`));
      return;
    } catch (err) {
      say(warn(err instanceof Error ? err.message : String(err)));
      return;
    }
  }
}

export async function handleCd(arg: string): Promise<void> {
  const want = cleanPath(arg);
  if (!want) {
    say(`  folder kerja : ${c.lav(state.cwd)}`);
    if (state.extraDirs.length) say(`  folder izin  : ${c.dim(state.extraDirs.join(', '))}`);
    return;
  }
  const target = path.resolve(state.cwd, want);
  try {
    if (!fs.statSync(target).isDirectory()) return say(warn(`Bukan folder: ${target}`));
  } catch (err) {
    return say(warn(`Folder tidak bisa dibuka: ${err instanceof Error ? err.message : String(err)}`));
  }
  state.cwd = target;
  resetFileCache();
  const { projectSkills, hasProjectMemory } = await syncProjectTrust();
  setStatus(composerStatus);
  say(ok(`Folder kerja: ${c.lav(target)}`));
  if (!state.projectTrusted && (projectSkills.length || hasProjectMemory)) {
    say(c.dim('  memori repo diabaikan (belum diizinkan) — /reload setelah ubah config'));
  }
}

export function handleAddDir(arg: string): void {
  const want = cleanPath(arg);
  if (!want) {
    if (!state.extraDirs.length) return say(c.dim('Belum ada folder tambahan. Pakai /add-dir <folder>.'));
    say('  folder tambahan:');
    for (const p of state.extraDirs) say(`   ${c.lav(p)}`);
    return;
  }
  const target = path.resolve(state.cwd, want);
  const i = state.extraDirs.findIndex((p) => p.toLowerCase() === target.toLowerCase());
  if (i >= 0) {
    state.extraDirs.splice(i, 1);
    setStatus(composerStatus);
    return say(ok(`Folder izin dihapus: ${target}`));
  }
  try {
    if (!fs.statSync(target).isDirectory()) return say(warn(`Bukan folder: ${target}`));
  } catch (err) {
    return say(warn(`Folder tidak bisa dibuka: ${err instanceof Error ? err.message : String(err)}`));
  }
  state.extraDirs.push(target);
  setStatus(composerStatus);
  say(ok(`Folder izin ditambah: ${c.lav(target)}`));
}

export async function handleTugas(arg: string): Promise<void> {
  if (!arg) return say(warn('Pakai: /tugas <path file>. Contoh: /tugas "C:\\Users\\me\\Documents\\bab1.md"'));
  const clean = cleanPath(arg);
  try {
    const doc = await readDoc(clean);
    state.file = doc;
    const size = `${(doc.bytes / 1024).toFixed(1)} kB`;
    say(ok(`📄 ${doc.nama} — ${size}, ${doc.kind}${doc.truncated ? c.maroon(' (dipotong ke batas aman)') : ''}`));
    if (doc.truncated) say(c.dim('File kepanjangan, hanya bagian awal yang dipakai. Untuk dokumen besar, panggil per-bab.'));
  } catch (err) {
    state.file = null;
    say(warn(err instanceof Error ? err.message : String(err)));
  }
}

export async function confirmOutside(abs: string): Promise<boolean> {
  if (state.headless) return false;
  if (state.cfg.external === 'trust') {
    if (!state.extraDirs.includes(abs)) state.extraDirs.push(abs);
    say(c.dim(`  izin otomatis: ${stripEsc(abs)}`));
    return true;
  }
  const ans = await ask('Izinkan akses?', {
    select: [
      { label: 'Izinkan', desc: abs, value: 'yes' },
      { label: 'Tolak', desc: 'path tetap diblokir', value: 'no' },
    ],
  });
  if (ans !== 'yes') return false;
  if (!state.extraDirs.includes(abs)) state.extraDirs.push(abs);
  setStatus(composerStatus);
  say(ok(`Akses diizinkan: ${abs}`));
  return true;
}
