// fiscal-reforma: validações dos campos da tela de Reforma tributária.
// Fica fora de "use server" porque Server Actions só podem exportar funções async.
import { conferirLimites } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Percentual com vírgula ou ponto, dentro de 0..100 ("Alíquota inválida."). */
export function percento(fd: FormData, campo: string): number {
  conferirLimites(fd);
  const bruto = s(fd, campo);
  const n = Number(bruto.replace(",", "."));
  if (bruto === "" || !Number.isFinite(n) || n < 0 || n > 100) throw new Error("Alíquota inválida.");
  return n;
}

/** Ano do fato gerador: inteiro em 2026..2099 ("Ano inválido."). */
export function anoValido(fd: FormData, campo: string): number {
  conferirLimites(fd);
  const n = Number(s(fd, campo));
  if (!Number.isInteger(n) || n < 2026 || n > 2099) throw new Error("Ano inválido.");
  return n;
}

/** Competência do PGDAS-D: AAAA-MM ("Competência inválida (AAAA-MM)."). */
export function competenciaValida(fd: FormData, campo: string): string {
  conferirLimites(fd);
  const bruto = s(fd, campo);
  if (!/^\d{4}-\d{2}$/.test(bruto)) throw new Error("Competência inválida (AAAA-MM).");
  return bruto;
}

/** URL http(s) ou vazia (a calculadora é opcional). */
export function urlOuVazia(fd: FormData, campo: string): string {
  const v = s(fd, campo);
  if (v.length > 2000 || (v !== "" && !/^https?:\/\/.+/.test(v))) throw new Error("Informe uma URL http(s) ou deixe vazia.");
  return v;
}
