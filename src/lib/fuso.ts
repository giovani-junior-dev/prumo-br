// Carrega Company.timezone uma vez por processo e deixa em memória (src/lib/contabil/datas.ts).
// salvarFinanceiro troca na hora com trocarFuso; outro processo pega na próxima subida.
import { prisma } from "@/lib/db";
import { definirFuso, FUSO_PADRAO } from "@/lib/contabil/datas";

const memoria = globalThis as unknown as { __fusoCarregado?: Promise<void> };

export function carregarFuso(): Promise<void> {
  memoria.__fusoCarregado ??= prisma.company
    .findFirst({ select: { timezone: true } })
    .then((c) => definirFuso(c?.timezone || FUSO_PADRAO))
    .catch((e) => {
      memoria.__fusoCarregado = undefined;
      console.error("Fuso da empresa: usando o padrão.", e);
    });
  return memoria.__fusoCarregado;
}

/** Troca o fuso em memória depois de salvar as configurações. */
export function trocarFuso(fuso: string) {
  definirFuso(fuso);
  memoria.__fusoCarregado = Promise.resolve();
}
