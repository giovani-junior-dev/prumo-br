// Lançamentos manuais recorrentes (spec 08). A rotina lancamentos:recorrentes chama gerarRecorrentes.
import type { RecurringJournal } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { today } from "@/lib/contabil/datas";
import { validateJournal, type PostingLine } from "@/lib/contabil/razao";
import { FREQUENCIAS, proximaData, type Frequencia } from "@/lib/contabil/recorrencia";
import { createJournal, fotoLancamento, nextNumber } from "./razao";
import { lim } from "@/lib/limites";

const linha = z.object({
  accountId: z.string().max(...lim("id", "Conta")).min(1, "Escolha a conta de cada linha."),
  debit: z.number().int().min(0),
  credit: z.number().int().min(0),
  description: z.string().max(...lim("descricao", "Descrição")).default(""),
  taxRateId: z.string().max(...lim("id", "Alíquota")).nullish(),
  tracking1Id: z.string().max(...lim("id", "Rastreio 1")).nullish(),
  tracking2Id: z.string().max(...lim("id", "Rastreio 2")).nullish(),
});

export const recorrenteSchema = z.object({
  id: z.string().max(...lim("id", "Identificador")).nullish(),
  narration: z.string().trim().max(...lim("descricao", "Histórico")).min(3, "Descreva o lançamento."),
  lines: z.array(linha),
  frequency: z.enum(Object.keys(FREQUENCIAS) as [Frequencia, ...Frequencia[]]),
  nextRunDate: z.date({ required_error: "Informe a próxima data." }),
  endDate: z.date().nullish(),
  autoPost: z.boolean(),
  active: z.boolean().default(true),
});
export type RecorrenteInput = z.input<typeof recorrenteSchema>;

export function linhasDoModelo(r: RecurringJournal): PostingLine[] {
  return JSON.parse(r.lines || "[]");
}

export async function salvarRecorrente(input: RecorrenteInput) {
  const r = recorrenteSchema.parse(input);
  const lines = r.lines.filter((l) => l.debit || l.credit);
  validateJournal(lines);
  if (r.endDate && r.endDate < r.nextRunDate) throw new Error("A data final é anterior à próxima data.");
  const data = { narration: r.narration, lines: JSON.stringify(lines), frequency: r.frequency, nextRunDate: r.nextRunDate, endDate: r.endDate ?? null, autoPost: r.autoPost, active: r.active };
  return prisma.$transaction(async (tx) => {
    const antes = r.id ? await tx.recurringJournal.findUniqueOrThrow({ where: { id: r.id } }) : null;
    const depois = antes ? await tx.recurringJournal.update({ where: { id: antes.id }, data }) : await tx.recurringJournal.create({ data });
    await registrar(tx, { entity: "RecurringJournal", entityId: depois.id, action: antes ? "UPDATE" : "CREATE", before: antes, after: depois, summary: antes ? undefined : `Modelo recorrente: ${depois.narration}` });
    return depois;
  });
}

export async function alternarRecorrente(id: string) {
  await prisma.$transaction(async (tx) => {
    const antes = await tx.recurringJournal.findUniqueOrThrow({ where: { id } });
    const depois = await tx.recurringJournal.update({ where: { id }, data: { active: !antes.active } });
    await registrar(tx, { entity: "RecurringJournal", entityId: id, action: "UPDATE", before: antes, after: depois });
  });
}

export async function excluirRecorrente(id: string) {
  await prisma.$transaction(async (tx) => {
    const antes = await tx.recurringJournal.findUniqueOrThrow({ where: { id } });
    await tx.recurringJournal.delete({ where: { id } });
    await registrar(tx, { entity: "RecurringJournal", entityId: id, action: "DELETE", before: antes, summary: `Modelo recorrente excluído: ${antes.narration}` });
  });
}

/**
 * Gera os lançamentos devidos até `hoje` (inclusive os atrasados, um por período), avança a próxima data
 * e desativa o modelo depois da data final. Idempotente: o lançamento do mesmo modelo e data não é criado de novo.
 * Devolve quantos lançamentos foram criados e os erros de cada modelo.
 */
export async function gerarRecorrentes(hoje: Date = today()): Promise<{ criados: number; erros: string[] }> {
  const modelos = await prisma.recurringJournal.findMany({ where: { active: true, nextRunDate: { lte: hoje } } });
  let criados = 0;
  const erros: string[] = [];
  for (const m of modelos) {
    let data = m.nextRunDate;
    // Erro num modelo (ex.: período bloqueado) fica em `erros` e para só esse modelo, na data que falhou.
    try {
      while (data <= hoje && (!m.endDate || data <= m.endDate)) {
        const atual = data;
        const prox = proximaData(atual, m.frequency as Frequencia);
        const fim = Boolean(m.endDate && prox > m.endDate);
        criados += await prisma.$transaction(async (tx) => {
          const ja = await tx.journal.findFirst({ where: { sourceType: "MANUAL", sourceId: m.id, date: atual } });
          let n = 0;
          if (!ja) {
            const j = await createJournal(tx, {
              date: atual,
              narration: m.narration,
              sourceType: "MANUAL",
              sourceId: m.id,
              status: m.autoPost ? "POSTED" : "DRAFT",
              number: await nextNumber(tx, "JOURNAL"),
              lines: linhasDoModelo(m),
            });
            await registrar(tx, { entity: "Journal", entityId: j.id, action: "CREATE", after: await fotoLancamento(tx, j.id), summary: `Gerado pelo modelo recorrente: ${m.narration}` });
            n = 1;
          }
          await tx.recurringJournal.update({ where: { id: m.id }, data: { nextRunDate: prox, active: !fim } });
          return n;
        });
        data = prox;
      }
    } catch (e) {
      erros.push(`${m.narration}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { criados, erros };
}
