// Texto para as fontes padrão do PDF (StandardFonts do pdf-lib: Helvetica, Times, Courier), que só
// codificam WinAnsi (Windows-1252). Fora dele o pdf-lib lança "WinAnsi cannot encode". Todo texto
// desenhado com essas fontes passa por aqui.

/** Os 27 caracteres do Windows-1252 entre 0x80 e 0x9F; o resto do WinAnsi é 0x20–0x7E e 0xA0–0xFF. */
const EXTRAS_WINANSI = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

const EQUIVALENTES: Record<string, string> = {
  "\u2212": "-", // − sinal de menos
  "\u2010": "-", // ‐ hífen
  "\u2011": "-", // ‑ hífen inseparável
  "\u2012": "-", // ‒ traço de algarismo
  "\u2043": "-", // ⁃ marcador hífen
  "\u2015": "\u2014", // ― barra horizontal → — travessão
  "\u201b": "'", // ‛
  "\u2032": "'", // ′ linha (minuto)
  "\u201f": '"', // ‟
  "\u2033": '"', // ″ duas linhas (segundo)
  "\u2264": "<=", // ≤
  "\u2265": ">=", // ≥
  "\u2260": "!=", // ≠
  "\u2192": "->", // →
  "\u2190": "<-", // ←
  "\n": " ",
  "\r": " ",
  "\t": " ",
  "\u00a0": " ", // espaço inseparável (o Intl usa em "R$ 1,00"): está no WinAnsi, mas sai como espaço comum
};
// espaços tipográficos (fino, estreito, de algarismo...) viram espaço; os de largura zero somem
for (const c of "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000") EQUIVALENTES[c] = " ";
for (const c of "\u200b\u200c\u200d\u2060\ufeff") EQUIVALENTES[c] = "";

function noWinAnsi(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || EXTRAS_WINANSI.has(ch);
}

/** Letra fora do WinAnsi sem o acento (ő → o, ź → z); vazio se não tiver forma assim. */
function semAcento(ch: string): string {
  const base = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return base && base !== ch && [...base].every(noWinAnsi) ? base : "";
}

/**
 * Troca o que as fontes padrão do PDF não codificam por um equivalente: − → -, espaços e aspas
 * tipográficos, ≤ → <=, letra com acento estrangeiro sem o acento. Acentos do português, €, “ ” e —
 * ficam como estão. O que não tem equivalente vira "?".
 */
export function paraWinAnsi(texto: string): string {
  let out = "";
  for (const ch of texto.normalize("NFC")) {
    if (ch in EQUIVALENTES) out += EQUIVALENTES[ch];
    else if (noWinAnsi(ch)) out += ch;
    else out += semAcento(ch) || "?";
  }
  return out;
}
