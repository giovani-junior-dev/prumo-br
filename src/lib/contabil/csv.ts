// Campo de CSV separado por ";" (spec 07): aspas quando precisa e, contra injeção de fórmula ao abrir
// na planilha, apóstrofo antes de texto que começa com =, +, -, @, tab, LF ou retorno — inclusive com
// brancos antes do sinal e nas formas de largura total ＝ ＋ － ＠ e a barra vertical (R8). Número puro
// (também no formato pt-BR do formatNum, ex. "-1.234,56") continua número, sem apóstrofo.
// Esta é a única regra de fórmula do código; toCsv (exportar) usa a mesma função.
const NUMERO_PURO = /^-?\d+([.,]\d+)?$/;
// formatNum pt-BR: dígitos com separadores ("5", "-5", "1.234,56", "1,234.56").
const NUMERO_FORMATADO = /^[-+]?\d[\d.,]*$/;
const INICIO_FORMULA = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠|])/;

export function protegerFormula(s: string): string {
  if (NUMERO_PURO.test(s) || NUMERO_FORMATADO.test(s)) return s;
  return INICIO_FORMULA.test(s) ? `'${s}` : s;
}

export function campoCsv(s: string): string {
  const t = protegerFormula(s);
  return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
