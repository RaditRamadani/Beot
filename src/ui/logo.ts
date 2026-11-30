// Logo blok 3 baris. Disusun per huruf supaya spasi selalu pas.
const LETTERS: Record<string, [string, string, string]> = {
  B: ['█▀▀▄', '█▀▀▄', '▀▀▀ '],
  E: ['█▀▀▀', '█▀▀ ', '▀▀▀▀'],
  O: ['█▀▀█', '█  █', '▀▀▀▀'],
  T: ['▀▀█▀▀', '  █  ', '  ▀  '],
};

export const LOGO_WIDTH = 20;

// Di bawah lebar ini logo tidak dipakai (kolom terlalu sempit untuk meta).
export const LOGO_MIN_WIDTH = 44;

export function logoRows(): [string, string, string] {
  const chars = ['B', 'E', 'O', 'T'] as const;
  return [
    chars.map((ch) => LETTERS[ch][0]).join(' '),
    chars.map((ch) => LETTERS[ch][1]).join(' '),
    chars.map((ch) => LETTERS[ch][2]).join(' '),
  ];
}
