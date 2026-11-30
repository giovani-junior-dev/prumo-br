// Alíquotas da reforma (fiscal-reforma): nominais por ano (regime regular, gravadas na tela
// pelo dev-2) e efetivas do PGDAS-D por competência (Simples Nacional). Percentuais como a
// calculadora espera (8.8 = 8,8%).
import { prisma } from "@/lib/db";

const ANO_MIN = 2026;
const ANO_MAX = 2099;

const COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/;

function validarPercentuais(valores: number[]): void {
  for (const v of valores) {
    if (!(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100)) {
      throw new Error("Alíquota inválida.");
    }
  }
}

export async function nominaisDoAno(ano: number): Promise<{ cbs: number; ibsUf: number; ibsMun: number } | null> {
  const a = await prisma.aliquotaNominal.findUnique({ where: { ano } });
  return a ? { cbs: a.cbs, ibsUf: a.ibsUf, ibsMun: a.ibsMun } : null;
}

export async function salvarNominais(input: { ano: number; cbs: number; ibsUf: number; ibsMun: number }): Promise<void> {
  if (!(Number.isInteger(input.ano) && input.ano >= ANO_MIN && input.ano <= ANO_MAX)) {
    throw new Error("Ano inválido.");
  }
  validarPercentuais([input.cbs, input.ibsUf, input.ibsMun]);
  await prisma.aliquotaNominal.upsert({
    where: { ano: input.ano },
    update: { cbs: input.cbs, ibsUf: input.ibsUf, ibsMun: input.ibsMun },
    create: { ano: input.ano, cbs: input.cbs, ibsUf: input.ibsUf, ibsMun: input.ibsMun },
  });
}

export async function efetivasDoMes(competencia: string): Promise<{ pCBSSN: number; pIBSSN: number } | null> {
  const a = await prisma.aliquotaSimples.findUnique({ where: { competencia } });
  return a ? { pCBSSN: a.pCBSSN, pIBSSN: a.pIBSSN } : null;
}

export async function salvarEfetivas(input: { competencia: string; pCBSSN: number; pIBSSN: number }): Promise<void> {
  if (!COMPETENCIA.test(input.competencia)) {
    throw new Error("Competência inválida (AAAA-MM).");
  }
  validarPercentuais([input.pCBSSN, input.pIBSSN]);
  await prisma.aliquotaSimples.upsert({
    where: { competencia: input.competencia },
    update: { pCBSSN: input.pCBSSN, pIBSSN: input.pIBSSN },
    create: { competencia: input.competencia, pCBSSN: input.pCBSSN, pIBSSN: input.pIBSSN },
  });
}
