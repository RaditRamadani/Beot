import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Persona } from '../types.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PERSONA_DIR = path.resolve(HERE, '..', '..', 'personas');

export function loadPersonas(dir = PERSONA_DIR): Persona[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  const personas: Persona[] = [];
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Partial<Persona>;
      if (!data.nama || !data.system_prompt) continue;
      personas.push({ suhu: 0.7, ...data, nama: data.nama, system_prompt: data.system_prompt, file });
    } catch {
      // file rusak: lewati, jangan bikin seluruh app gagal
    }
  }
  return personas.sort((a, b) => a.nama.localeCompare(b.nama));
}
