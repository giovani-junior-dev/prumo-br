// Cadastro das regras bancárias (spec 08). A aplicação na conciliação fica em ./banco.ts.
import type { BankRule } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { RegraInvalida, ratear, type RegraBancaria } from "@/lib/contabil/regras-bancarias";
import { lim } from "@/lib/limites";

/** Linha do banco (JSON em texto) para a regra pura. */
export function lerRegra(r: BankRule): RegraBancaria & { createdAt: Date } {
  return {
    ...r,
    kind: r.kind as RegraBancaria["kind"],
    matchMode: r.matchMode === "ANY" ? "ANY" : "ALL",
    conditions: JSON.parse(r.conditions || "[]"),
    lines: JSON.parse(r.lines || "[]"),
  };
}

export async function listarRegras(where: { bankAccountId?: string } = {}) {
  const rows = await prisma.bankRule.findMany({
    where: where.bankAccountId ? { OR: [{ bankAccountId: where.bankAccountId }, { bankAccountId: null }] } : undefined,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(lerRegra);
}

const condicao = z.object({
  campo: z.enum(["favorecido", "descricao", "referencia", "valor"]),
  op: z.enum(["contem", "igual", "comeca", "maior", "menor", "entre"]),
  valor: z.string().trim().max(...lim("descricao", "Valor da condição")).min(1, "Preencha o valor de cada condição."),
  valor2: z.string().trim().max(...lim("descricao", "Valor da condição")).optional(),
});
const linha = z.object({
  accountId: z.string().max(...lim("id", "Conta")).min(1, "Escolha a conta de cada linha do rateio."),
  taxRateId: z.string().max(...lim("id", "Alíquota")).nullish(),
  tracking1Id: z.string().max(...lim("id", "Rastreio 1")).nullish(),
  tracking2Id: z.string().max(...lim("id", "Rastreio 2")).nullish(),
  descricao: z.string().max(...lim("descricao", "Descrição")).default(""),
  fixo: z.number().int().positive().nullish(),
  percentual: z.number().positive().nullish(),
});
export const regraSchema = z.object({
  id: z.string().max(...lim("id", "Identificador")).nullish(),
  name: z.string().trim().max(...lim("nome", "Nome")).min(1, "Dê um nome à regra."),
  kind: z.enum(["SPEND", "RECEIVE", "TRANSFER"]),
  bankAccountId: z.string().max(...lim("id", "Conta bancária")).nullish(),
  matchMode: z.enum(["ALL", "ANY"]),
  conditions: z.array(condicao),
  contactId: z.string().max(...lim("id", "Contato")).nullish(),
  reference: z.string().max(...lim("referencia", "Referência")).default(""),
  lines: z.array(linha),
  transferBankAccountId: z.string().max(...lim("id", "Conta de destino")).nullish(),
  active: z.boolean().default(true),
});
export type RegraInput = z.input<typeof regraSchema>;

/** Confere o cadastro: condições, rateio que fecha 100% e conta de destino da transferência. */
function validar(r: z.output<typeof regraSchema>) {
  if (!r.conditions.length) throw new RegraInvalida("Inclua pelo menos uma condição.");
  for (const c of r.conditions) if (c.op === "entre" && !c.valor2) throw new RegraInvalida("Na condição \"entre\", preencha os dois valores.");
  if (r.kind === "TRANSFER") {
    if (!r.transferBankAccountId) throw new RegraInvalida("Escolha a outra conta bancária da transferência.");
    if (r.transferBankAccountId === r.bankAccountId) throw new RegraInvalida("A transferência precisa ir para outra conta.");
    return;
  }
  if (!r.lines.length) throw new RegraInvalida("Inclua pelo menos uma linha no rateio.");
  for (const l of r.lines) if (l.fixo && l.percentual) throw new RegraInvalida("Cada linha do rateio é valor fixo ou percentual, não os dois.");
  if (r.lines.some((l) => !l.fixo)) {
    // Os percentuais são conferidos com um valor qualquer maior que os fixos.
    const fixos = r.lines.reduce((s, l) => s + (l.fixo ?? 0), 0);
    ratear(fixos + 10_000, r.lines);
  }
}

export async function salvarRegra(input: RegraInput) {
  const r = regraSchema.parse(input);
  validar(r);
  const data = {
    name: r.name,
    kind: r.kind,
    bankAccountId: r.bankAccountId || null,
    matchMode: r.matchMode,
    conditions: JSON.stringify(r.conditions),
    contactId: r.contactId || null,
    reference: r.reference,
    lines: JSON.stringify(r.kind === "TRANSFER" ? [] : r.lines),
    transferBankAccountId: r.kind === "TRANSFER" ? r.transferBankAccountId || null : null,
    active: r.active,
  };
  return prisma.$transaction(async (tx) => {
    const antes = r.id ? await tx.bankRule.findUniqueOrThrow({ where: { id: r.id } }) : null;
    const ultima = await tx.bankRule.aggregate({ _max: { position: true } });
    const depois = antes ? await tx.bankRule.update({ where: { id: antes.id }, data }) : await tx.bankRule.create({ data: { ...data, position: (ultima._max.position ?? 0) + 1 } });
    await registrar(tx, { entity: "BankRule", entityId: depois.id, action: antes ? "UPDATE" : "CREATE", before: antes, after: depois, summary: antes ? undefined : `Regra criada: ${depois.name}` });
    return depois;
  });
}

/** Troca a posição com a regra vizinha. */
export async function moverRegra(id: string, dir: "subir" | "descer") {
  await prisma.$transaction(async (tx) => {
    const todas = await tx.bankRule.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
    const i = todas.findIndex((r) => r.id === id);
    const j = dir === "subir" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= todas.length) return;
    [todas[i], todas[j]] = [todas[j], todas[i]];
    // Renumera tudo: posições repetidas (cadastro antigo) também ficam em ordem.
    for (const [k, r] of todas.entries()) if (r.position !== k + 1) await tx.bankRule.update({ where: { id: r.id }, data: { position: k + 1 } });
  });
}

export async function alternarRegra(id: string) {
  await prisma.$transaction(async (tx) => {
    const antes = await tx.bankRule.findUniqueOrThrow({ where: { id } });
    const depois = await tx.bankRule.update({ where: { id }, data: { active: !antes.active } });
    await registrar(tx, { entity: "BankRule", entityId: id, action: "UPDATE", before: antes, after: depois });
  });
}

export async function excluirRegra(id: string) {
  await prisma.$transaction(async (tx) => {
    const antes = await tx.bankRule.findUniqueOrThrow({ where: { id } });
    await tx.bankRule.delete({ where: { id } });
    await registrar(tx, { entity: "BankRule", entityId: id, action: "DELETE", before: antes, summary: `Regra excluída: ${antes.name}` });
  });
}
