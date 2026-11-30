// Grade do orçamento (conta → 12 meses) como o texto digitado no navegador. O que vai para o
// servidor sai do texto atual: Enter numa célula envia o valor digitado mesmo sem sair do campo.
import { formatNum, parseBRL } from "@/lib/contabil/dinheiro";

export type Textos = Record<string, string[]>;

export const textoDoValor = (centavos: number) => (centavos ? formatNum(centavos) : "");

export function textosIniciais(ids: string[], inicial: Record<string, number[]>): Textos {
  return Object.fromEntries(ids.map((id) => [id, (inicial[id] ?? Array(12).fill(0)).map(textoDoValor)]));
}

export function gradeDosTextos(textos: Textos): Record<string, number[]> {
  return Object.fromEntries(Object.entries(textos).map(([id, linha]) => [id, linha.map((t) => parseBRL(t) ?? 0)]));
}

export function editarCelula(textos: Textos, id: string, mes: number, texto: string): Textos {
  return { ...textos, [id]: textos[id].map((t, i) => (i === mes ? texto : t)) };
}

/** Muda quando o servidor manda outros valores (preencher, importar, salvar). */
export function assinaturaDaGrade(ids: string[], inicial: Record<string, number[]>): string {
  return JSON.stringify(ids.map((id) => [id, inicial[id] ?? null]));
}

/** Garante que o FormData leve a grade do estado mais recente, mesmo se o submit ocorrer antes do re-render do input oculto. */
export function aplicarGradeNoFormData(fd: FormData, textos: Textos): FormData {
  fd.set("grade", JSON.stringify(gradeDosTextos(textos)));
  return fd;
}
