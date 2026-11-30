// Datas são guardadas ao meio-dia UTC para não "virar o dia" em fusos diferentes.
// O dia de "hoje" segue o fuso da empresa (Company.timezone), guardado em memória por
// definirFuso (src/lib/fuso.ts lê do banco uma vez e troca ao salvar as configurações).

const DAY = 86_400_000;

export const FUSO_PADRAO = "America/Sao_Paulo";

// Em globalThis para valer entre os bundles do mesmo processo (instrumentation, páginas, actions).
const memoria = globalThis as unknown as { __fusoPrumo?: string };
const formatos = new Map<string, Intl.DateTimeFormat>();

export function fusoValido(fuso: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: fuso });
    return true;
  } catch {
    return false;
  }
}

export function fusoAtual(): string {
  return memoria.__fusoPrumo ?? FUSO_PADRAO;
}

export function definirFuso(fuso: string): void {
  if (!fusoValido(fuso)) throw new Error(`Fuso horário desconhecido: ${fuso}.`);
  memoria.__fusoPrumo = fuso;
}

/** Dia do calendário do instante `d` no fuso, ao meio-dia UTC. */
function diaNoFuso(d: Date, fuso: string): Date {
  let f = formatos.get(fuso);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" });
    formatos.set(fuso, f);
  }
  const p = f.formatToParts(d);
  const v = (t: "year" | "month" | "day") => Number(p.find((x) => x.type === t)!.value);
  return new Date(Date.UTC(v("year"), v("month") - 1, v("day"), 12));
}

/** Só o dia (meio-dia UTC) do instante, no fuso da empresa. Data já gravada ao meio-dia UTC não muda. */
export function dateOnly(d: Date, fuso: string = fusoAtual()): Date {
  return diaNoFuso(d, fuso);
}

/** Data de hoje (meio-dia UTC), no fuso da empresa. */
export function today(agora: Date = new Date(), fuso: string = fusoAtual()): Date {
  return diaNoFuso(agora, fuso);
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY);
}

export function addMonths(d: Date, n: number): Date {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0, 12)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

export function diffDays(a: Date, b: Date): number {
  return Math.round((dateOnly(a).getTime() - dateOnly(b).getTime()) / DAY);
}

export function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 12));
}

export function endOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12));
}

export function startOfYear(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), 0, 1, 12));
}

/** Segunda-feira da semana da data. */
export function startOfWeek(d: Date): Date {
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(dateOnly(d), -dow);
}

/** dd/mm/aaaa */
export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d) : d;
  const dd = String(x.getUTCDate()).padStart(2, "0");
  const mm = String(x.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${x.getUTCFullYear()}`;
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** 13 nov */
export function formatShort(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MESES[d.getUTCMonth()]}`;
}

export function monthLabel(d: Date): string {
  return MESES[d.getUTCMonth()];
}

export function monthLong(d: Date): string {
  return `${MESES_LONGOS[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
}

/** yyyy-mm-dd para inputs type=date */
export function toInput(d: Date | null | undefined): string {
  if (!d) return "";
  return d.toISOString().slice(0, 10);
}

/** Aceita yyyy-mm-dd ou dd/mm/aaaa. */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const t = s.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], 12));
  m = /^(\d{4})(\d{2})(\d{2})/.exec(t); // OFX: 20261113
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return null;
}
