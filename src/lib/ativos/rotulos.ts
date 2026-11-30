// Rótulos em PT-BR do ativo imobilizado.
import type { Tone } from "@/lib/contabil/status";
import type { Metodo, Rateio } from "@/lib/contabil/depreciacao";

export const METODO_LABEL: Record<Metodo, string> = {
  NONE: "Sem depreciação",
  STRAIGHT_LINE: "Linha reta",
  DECLINING_150: "Saldo decrescente 150%",
  DECLINING_200: "Saldo decrescente 200%",
  FULL_PURCHASE: "Integral na compra",
};

export const RATEIO_LABEL: Record<Rateio, string> = {
  FULL_MONTH: "Mês cheio",
  ACTUAL_DAYS: "Dias corridos",
};

export const STATUS_ATIVO: Record<string, [label: string, tone: Tone]> = {
  DRAFT: ["Rascunho", "muted"],
  REGISTERED: ["Registrado", "success"],
  DISPOSED: ["Baixado", "neutral"],
};

/** "10% a.a." ou "60 meses" ou "—". */
export function vidaOuTaxa(a: { rate: number | null; lifeMonths: number | null }): string {
  if (a.lifeMonths) return `${a.lifeMonths} meses`;
  if (a.rate) return `${a.rate.toLocaleString("pt-BR")}% a.a.`;
  return "—";
}
