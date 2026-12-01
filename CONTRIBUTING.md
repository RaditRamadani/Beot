# Kontribusi

Terima kasih sudah mampir. Beot sengaja kecil: **satu proses, nol framework, satu dependensi**. Itu yang dijaga.

## Jalankan

```sh
npm install
npm test        # 51 cek + 7 E2E, tanpa API key dan tanpa jaringan
npm start       # coba manual (build otomatis)
```

Butuh Node 20+. Kode sumber ada di `src/` (TypeScript) dan dikompilasi ke `dist/` dengan `npm run build` — `npm test`/`npm start` sudah build sendiri. Untuk mencoba chat tanpa API key: `/model base http://localhost:11434/v1` (Ollama).

## Aturan yang tidak dinegosiasikan

1. **Jangan menambah dependensi runtime** untuk hal yang bisa ditulis < 150 baris (ZIP, PDF, tabel, diff, highlight sudah ditulis manual). Bila terpaksa, jelaskan alasannya di PR.
2. **Jangan menambah MCP/plugin/hooks/server.** Beot adalah satu proses yang bisa dibaca dalam satu malam.
3. Satu fitur = satu file `src/**/*.ts` baru, target < 400 baris. Kalau lebih, pecah.
4. Setiap perilaku baru wajib: **tes** (`selfcheck.js` atau `tests/`), lalu `README.md` + `beot-spec.md` disinkronkan.
5. Semua keluaran asing (model, file, nama host, clipboard) harus lewat `stripEsc` sebelum dirender.
6. Izin selalu default **tanya dulu**. Fitur baru yang bisa mengubah/mengirim data tidak boleh default `allow`.

## Peta kode

| File | Isi |
|---|---|
| `index.js` | shim ke `dist/index.js` (entry point CLI) |
| `src/index.ts` | REPL, perintah, loop chat + tool |
| `src/agent.ts` | eksekusi tool_call + batch read-only paralel |
| `src/tui/index.ts` | render frame, composer, popup, diff, tabel, mouse |
| `src/lib/llm.ts` | HTTP + parser SSE |
| `src/lib/filetools.ts` | baca/tulis/edit/cari + sandbox |
| `src/lib/rg.ts` | akselerator ripgrep + fallback JS walker |
| `src/lib/shell.ts` | `bash` + izin + tolak-keras |
| `src/lib/web.ts` | `web_fetch` + guard SSRF |
| `src/lib/exporttool.ts` | PDF/XLSX/DOCX/RTF tanpa dependensi |
| `src/lib/session.ts`, `src/lib/compact.ts` | sesi JSONL, ringkas riwayat |
| `src/lib/todo.ts`, `src/lib/cost.ts` | todo panel, harga |
| `src/ui/theme.ts` | palet + tema kustom |

## Menambah skill

Taruh `.md` di salah satu tempat (prioritas naik):

1. `skills-bawaan/` (ikut paket)
2. `~/.beot/skills/` (pribadi)
3. `<folder-kerja>/.beot/skills/` (per proyek, boleh di-commit)

Format:

```markdown
---
nama: nama-skill
deskripsi: satu kalimat kapan dipakai
---

Instruksi lengkap untuk model.
```

Cek dengan `/skill` lalu `npm test`.

## Menambah tema

`~/.beot/themes.json`:

```json
{ "senja": { "gold": "38;5;214", "lav": "38;5;180" } }
```

Hanya kode SGR (`angka;angka`). Nama `default`/`nord`/`senja`/`mono`/`kontras` tidak bisa ditimpa.

## Menambah persona

File JSON di `personas/`:

```json
{ "nama": "reviewer", "deskripsi": "fokus koreksi", "suhu": 0.4, "system_prompt": "..." }
```

## Sebelum kirim PR

- [ ] `npm test` hijau
- [ ] Tidak ada kunci API / path pribadi di diff
- [ ] `README.md` dan `beot-spec.md` ikut diperbarui
- [ ] Perubahan kecil dan satu tujuan per PR

Pertanyaan/ide: buka issue dulu, jelaskan masalahnya sebelum solusinya.
