// Ativo imobilizado: cadastro, registro, depreciação e baixa.
// A matemática fica em src/lib/contabil/depreciacao.ts; aqui só se grava o resultado.
import { z } from "zod";
import type { Asset, AssetType } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db";
import { METODOS, RATEIOS, baixa, depreciar, depreciavel, lancamentoDepreciacao, type AtivoCalculo, type Metodo, type Rateio } from "@/lib/contabil/depreciacao";
import { addDays, dateOnly, endOfMonth, formatDate } from "@/lib/contabil/datas";
import { createJournal, exigirPeriodoAberto, nextNumber, voidJournals } from "./razao";
import { registrar } from "@/lib/auditoria";
import type { CampoCsv } from "@/lib/importar/csv";
import type { ConfigImportacao } from "@/lib/importar/servidor";
import { METODO_LABEL, RATEIO_LABEL } from "@/lib/ativos/rotulos";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { LIMITES, caber, lim } from "@/lib/limites";

export interface AtivoInput {
  name: string;
  description?: string;
  serial?: string;
  typeId?: string | null;
  purchaseDate?: Date | null;
  purchasePrice?: number;
  startDate?: Date | null;
  method?: Metodo;
  rate?: number | null;
  lifeMonths?: number | null;
  averaging?: Rateio;
  residual?: number;
  warrantyUntil?: Date | null;
}

const ativoSchema = z.object({
  name: z.string().trim().max(...lim("nome", "Nome")).min(2, "Informe o nome do ativo."),
  description: z.string().max(...lim("descricao", "Descrição")).default(""),
  serial: z.string().max(...lim("referencia", "Número de série")).default(""),
  typeId: z.string().max(...lim("id", "Tipo")).nullish(),
  purchaseDate: z.date().nullish(),
  purchasePrice: z.number().int().min(0, "O custo não pode ser negativo.").default(0),
  startDate: z.date().nullish(),
  method: z.enum(METODOS).optional(),
  rate: z.number().positive("A taxa deve ser maior que zero.").max(100, "A taxa vai até 100% ao ano.").nullish(),
  lifeMonths: z.number().int().positive("A vida útil deve ser maior que zero.").nullish(),
  averaging: z.enum(RATEIOS).optional(),
  residual: z.number().int().min(0, "O residual não pode ser negativo.").default(0),
  warrantyUntil: z.date().nullish(),
});

/** Cria ou altera um rascunho. Sem método informado, o ativo herda o padrão do tipo. */
export async function salvarRascunho(input: AtivoInput & { sourceDocumentLineId?: string | null }, id?: string, outerTx?: Tx): Promise<string> {
  const v = ativoSchema.parse(input);
  const run = async (tx: Tx) => {
    const tipo = v.typeId ? await tx.assetType.findUnique({ where: { id: v.typeId } }) : null;
    if (v.typeId && !tipo) throw new Error("Tipo de ativo não encontrado.");
    const padrao = v.method === undefined && tipo;
    const data = {
      name: v.name,
      description: v.description,
      serial: v.serial,
      typeId: tipo?.id ?? null,
      purchaseDate: v.purchaseDate ?? null,
      purchasePrice: v.purchasePrice,
      startDate: v.startDate ?? null,
      method: padrao ? tipo.method : (v.method ?? "STRAIGHT_LINE"),
      rate: padrao ? tipo.rate : (v.rate ?? null),
      lifeMonths: padrao ? tipo.lifeMonths : (v.lifeMonths ?? null),
      averaging: padrao ? tipo.averaging : (v.averaging ?? "FULL_MONTH"),
      residual: v.residual,
      warrantyUntil: v.warrantyUntil ?? null,
    };
    if (id) {
      const atual = await tx.asset.findUniqueOrThrow({ where: { id } });
      if (atual.status !== "DRAFT") throw new Error("Só rascunhos podem ser alterados.");
      const depois = await tx.asset.update({ where: { id }, data });
      await registrar(tx, { entity: "Asset", entityId: id, action: "UPDATE", before: atual, after: depois });
      return id;
    }
    const number = await nextNumber(tx, "ASSET");
    const a = await tx.asset.create({ data: { ...data, number, sourceDocumentLineId: input.sourceDocumentLineId ?? null } });
    await registrar(tx, { entity: "Asset", entityId: a.id, action: "CREATE", after: a });
    return a.id;
  };
  return outerTx ? run(outerTx) : prisma.$transaction(run);
}

/** "Registrar como ativo": linha de conta a pagar aprovada, lançada numa conta de imobilizado. */
export async function criarAtivoDaLinha(lineId: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const linha = await tx.documentLine.findUnique({ where: { id: lineId }, include: { document: true } });
    if (!linha || linha.document.type !== "BILL") throw new Error("Linha de conta a pagar não encontrada.");
    if (!["AUTHORISED", "PAID"].includes(linha.document.status)) throw new Error("A conta a pagar precisa estar aprovada para virar ativo.");
    const conta = linha.accountId ? await tx.account.findUnique({ where: { id: linha.accountId } }) : null;
    if (conta?.type !== "FIXED_ASSET") throw new Error("Só linhas lançadas em conta de imobilizado viram ativo.");
    const existente = await tx.asset.findFirst({ where: { sourceDocumentLineId: linha.id } });
    if (existente) throw new Error(`Esta linha já virou o ativo ${existente.number}.`);
    const tipo = await tx.assetType.findFirst({ where: { assetAccountId: conta.id }, orderBy: { name: "asc" } });
    const custo = linha.document.taxMode === "INCLUSIVE" ? linha.lineAmount - linha.taxAmount : linha.lineAmount;
    return salvarRascunho(
      { name: caber(linha.description.split("\n")[0], LIMITES.nome), description: caber(`${linha.document.number} · ${linha.description}`, LIMITES.descricao), typeId: tipo?.id ?? null, purchaseDate: linha.document.issueDate, purchasePrice: custo, sourceDocumentLineId: linha.id },
      undefined,
      tx,
    );
  });
}

/** O que falta para o rascunho poder ser registrado. */
export function pendenciasDoRegistro(a: Asset, tipo: AssetType | null): string[] {
  const p: string[] = [];
  if (!tipo) p.push("escolha o tipo (ele traz as contas)");
  if (a.purchasePrice <= 0) p.push("informe o custo");
  if (!a.purchaseDate) p.push("informe a data da compra");
  if (a.residual > a.purchasePrice) p.push("o residual não pode passar do custo");
  if (a.method !== "NONE" && a.method !== "FULL_PURCHASE" && !a.rate && !a.lifeMonths) p.push("informe a vida útil ou a taxa");
  return p;
}

/** Registra os rascunhos em lote: todos ou nenhum. Registrar não lança nada (a compra já está no razão). */
export async function registrarAtivos(ids: string[], outerTx?: Tx): Promise<number> {
  if (!ids.length) throw new Error("Selecione ao menos um rascunho.");
  const run = async (tx: Tx) => {
    const ativos = await tx.asset.findMany({ where: { id: { in: ids } }, include: { type: true } });
    if (ativos.length !== new Set(ids).size) throw new Error("Ativo não encontrado.");
    const erros: string[] = [];
    for (const a of ativos) {
      if (a.status !== "DRAFT") erros.push(`${a.number}: já está registrado`);
      const p = pendenciasDoRegistro(a, a.type);
      if (p.length) erros.push(`${a.number}: ${p.join(", ")}`);
    }
    if (erros.length) throw new Error(`Não foi possível registrar. ${erros.join("; ")}.`);
    for (const a of ativos) {
      const { type: _tipo, ...antes } = a;
      const depois = await tx.asset.update({ where: { id: a.id }, data: { status: "REGISTERED", startDate: a.startDate ?? a.purchaseDate } });
      await registrar(tx, { entity: "Asset", entityId: a.id, action: "STATUS", before: antes, after: depois, summary: "Registrado" });
    }
    return ativos.length;
  };
  return outerTx ? run(outerTx) : prisma.$transaction(run);
}

/** Dados do ativo no formato do cálculo. */
export function paraCalculo(a: Asset): AtivoCalculo {
  if (!a.startDate && !a.purchaseDate) throw new Error(`O ativo ${a.number} não tem data de início.`);
  return {
    custo: a.purchasePrice,
    residual: a.residual,
    inicio: (a.startDate ?? a.purchaseDate)!,
    metodo: a.method as Metodo,
    taxaAnual: a.rate,
    vidaMeses: a.lifeMonths,
    rateio: a.averaging as Rateio,
  };
}

/** Anula um lançamento do módulo, conferindo a data de bloqueio (spec 02). */
async function anularLancamento(tx: Tx, journalId: string) {
  await voidJournals(tx, { id: journalId });
}

/** Último dia já depreciado pelas rodadas efetivadas, ou null. */
async function depreciadoAte(tx: Tx, assetId: string): Promise<Date | null> {
  const e = await tx.depreciationEntry.findFirst({ where: { assetId, run: { status: "POSTED" } }, orderBy: { to: "desc" } });
  return e?.to ?? null;
}

/** Depreciação do ativo desde o último período lançado até `ate`, sem passar do depreciável. */
async function pendente(tx: Tx, a: Asset, ate: Date, inicioEmpresa: Date | null): Promise<{ de: Date; valor: number }> {
  const calc = paraCalculo(a);
  const ultimo = await depreciadoAte(tx, a.id);
  let de = dateOnly(calc.inicio);
  if (inicioEmpresa && dateOnly(inicioEmpresa) > de) de = dateOnly(inicioEmpresa);
  if (ultimo && addDays(dateOnly(ultimo), 1) > de) de = addDays(dateOnly(ultimo), 1);
  const restante = depreciavel(calc) - a.accumulated;
  const valor = Math.max(0, Math.min(restante, depreciar(calc, de, ate)));
  return { de, valor };
}

/** Rodar depreciação até um fim de mês: um lançamento para todos os ativos registrados. */
export async function rodarDepreciacao(ate: Date, userName: string): Promise<{ runId: string; total: number; ativos: number }> {
  const fim = dateOnly(ate);
  if (fim.getTime() !== endOfMonth(fim).getTime()) throw new Error("Rode a depreciação até o fim de mês (último dia do mês).");
  return prisma.$transaction(async (tx) => {
    await exigirPeriodoAberto(tx, fim);
    const ultima = await tx.depreciationRun.findFirst({ where: { status: "POSTED" }, orderBy: [{ toDate: "desc" }, { createdAt: "desc" }] });
    if (ultima && fim < dateOnly(ultima.toDate)) throw new Error(`Já existe depreciação até ${formatDate(ultima.toDate)}. Escolha essa data ou uma posterior.`);
    const company = await tx.company.findFirst();
    const ativos = await tx.asset.findMany({ where: { status: "REGISTERED" }, include: { type: true }, orderBy: { number: "asc" } });
    const itens: { a: (typeof ativos)[number]; de: Date; valor: number }[] = [];
    for (const a of ativos) {
      const p = await pendente(tx, a, fim, company?.assetStartDate ?? null);
      if (p.valor > 0 && a.type) itens.push({ a, ...p });
    }
    if (!itens.length) throw new Error(`Nenhum ativo com depreciação a lançar até ${formatDate(fim)}.`);
    const run = await tx.depreciationRun.create({ data: { toDate: fim, createdBy: userName } });
    const lines = lancamentoDepreciacao(itens.map(({ a, valor }) => ({ numero: a.number, contaDespesa: a.type!.expenseAccountId, contaAcumulada: a.type!.accumulatedAccountId, valor })));
    const j = await createJournal(tx, { date: fim, narration: `Depreciação até ${formatDate(fim)}`, sourceType: "DEPRECIATION", sourceId: run.id, lines });
    const total = itens.reduce((t, i) => t + i.valor, 0);
    const lancada = await tx.depreciationRun.update({ where: { id: run.id }, data: { journalId: j.id } });
    await registrar(tx, { entity: "DepreciationRun", entityId: run.id, action: "CREATE", after: { ...lancada, total, ativos: itens.length }, summary: `Depreciação até ${formatDate(fim)}: ${formatBRL(total)}` });
    for (const { a, de, valor } of itens) {
      await tx.depreciationEntry.create({ data: { runId: run.id, assetId: a.id, amount: valor, from: de, to: fim } });
      await tx.asset.update({ where: { id: a.id }, data: { accumulated: { increment: valor } } });
      await registrar(tx, {
        entity: "Asset",
        entityId: a.id,
        action: "UPDATE",
        before: { accumulated: a.accumulated },
        after: { accumulated: a.accumulated + valor },
        summary: `Depreciação até ${formatDate(fim)}: ${formatBRL(valor)}`,
      });
    }
    return { runId: run.id, total, ativos: itens.length };
  });
}

/**
 * Desfaz só a última rodada efetivada: anula o lançamento, marca a rodada e devolve o acumulado.
 * `userName` fica na assinatura para a auditoria da spec 02.
 */
export async function desfazerUltimaRodada(userName: string): Promise<{ toDate: Date }> {
  void userName;
  return prisma.$transaction(async (tx) => {
    const run = await tx.depreciationRun.findFirst({ where: { status: "POSTED" }, orderBy: [{ toDate: "desc" }, { createdAt: "desc" }], include: { entries: { include: { asset: true } } } });
    if (!run) throw new Error("Não há rodada de depreciação para desfazer.");
    const baixados = run.entries.filter((e) => e.asset.status === "DISPOSED").map((e) => e.asset.number);
    if (baixados.length) throw new Error(`Desfaça antes a baixa de ${baixados.join(", ")}.`);
    if (run.journalId) await anularLancamento(tx, run.journalId);
    await tx.depreciationRun.update({ where: { id: run.id }, data: { status: "ROLLED_BACK" } });
    await registrar(tx, { entity: "DepreciationRun", entityId: run.id, action: "VOID", before: { status: "POSTED" }, after: { status: "ROLLED_BACK" }, summary: `Depreciação até ${formatDate(run.toDate)} desfeita` });
    for (const e of run.entries) {
      await tx.asset.update({ where: { id: e.assetId }, data: { accumulated: { decrement: e.amount } } });
      await registrar(tx, {
        entity: "Asset",
        entityId: e.assetId,
        action: "UPDATE",
        before: { accumulated: e.asset.accumulated },
        after: { accumulated: e.asset.accumulated - e.amount },
        summary: `Depreciação até ${formatDate(run.toDate)} desfeita: ${formatBRL(e.amount)}`,
      });
    }
    return { toDate: run.toDate };
  });
}

/** Baixa ou venda. Antes deprecia até a data; tudo vai num lançamento só. */
export async function baixarAtivo(input: { id: string; date: Date; price: number; bankAccountId?: string | null }, userName: string): Promise<{ gainLoss: number }> {
  void userName;
  const date = dateOnly(input.date);
  return prisma.$transaction(async (tx) => {
    const a = await tx.asset.findUniqueOrThrow({ where: { id: input.id }, include: { type: true } });
    if (a.status !== "REGISTERED" || !a.type) throw new Error("Só ativos registrados podem ser baixados ou vendidos.");
    const ultimo = await depreciadoAte(tx, a.id);
    if (ultimo && date < dateOnly(ultimo)) throw new Error(`O ativo ${a.number} já foi depreciado até ${formatDate(ultimo)}. Baixe nessa data ou depois, ou desfaça a depreciação.`);
    const banco = input.bankAccountId ? await tx.bankAccount.findUnique({ where: { id: input.bankAccountId } }) : null;
    if (input.bankAccountId && !banco) throw new Error("Conta bancária não encontrada.");
    const contas = await tx.account.findMany({ where: { systemKey: { in: ["ASSET_GAIN", "ASSET_LOSS"] } } });
    const ganho = contas.find((c) => c.systemKey === "ASSET_GAIN");
    const perda = contas.find((c) => c.systemKey === "ASSET_LOSS");
    if (!ganho || !perda) throw new Error("Faltam as contas de ganho e perda na baixa de imobilizado no plano de contas.");

    const company = await tx.company.findFirst();
    const acerto = await pendente(tx, a, date, company?.assetStartDate ?? null);
    const descricao = `Baixa ${a.number} · ${a.name}`;
    const r = baixa({
      custo: a.purchasePrice,
      acumulada: a.accumulated + acerto.valor,
      preco: input.price,
      contas: { imobilizado: a.type.assetAccountId, acumulada: a.type.accumulatedAccountId, banco: banco?.accountId ?? null, ganho: ganho.id, perda: perda.id },
      descricao,
    });
    const depreciacao = acerto.valor
      ? lancamentoDepreciacao([{ numero: a.number, contaDespesa: a.type.expenseAccountId, contaAcumulada: a.type.accumulatedAccountId, valor: acerto.valor }])
      : [];
    const j = await createJournal(tx, {
      date,
      narration: `${input.price > 0 ? "Venda" : "Baixa"} do ativo ${a.number} · ${a.name}`,
      sourceType: "ASSET_DISPOSAL",
      sourceId: a.id,
      lines: [...depreciacao, ...r.linhas],
    });
    await tx.assetDisposal.create({
      data: { assetId: a.id, date, price: input.price, bankAccountId: banco?.id ?? null, journalId: j.id, gainLoss: r.ganhoPerda, depreciation: acerto.valor },
    });
    const { type: _tipo, ...antes } = a;
    const depois = await tx.asset.update({ where: { id: a.id }, data: { status: "DISPOSED", accumulated: { increment: acerto.valor } } });
    const resultado = r.ganhoPerda > 0 ? `ganho de ${formatBRL(r.ganhoPerda)}` : r.ganhoPerda < 0 ? `perda de ${formatBRL(-r.ganhoPerda)}` : "sem ganho nem perda";
    const como = input.price > 0 ? `Venda em ${formatDate(date)} por ${formatBRL(input.price)}` : `Baixa em ${formatDate(date)}`;
    await registrar(tx, { entity: "Asset", entityId: a.id, action: "STATUS", before: antes, after: depois, summary: `${como}, ${resultado}` });
    return { gainLoss: r.ganhoPerda };
  });
}

/** Desfaz a baixa: anula o lançamento (com a depreciação de acerto) e volta o ativo para registrado. */
export async function desfazerBaixa(id: string, userName: string): Promise<void> {
  void userName;
  await prisma.$transaction(async (tx) => {
    const a = await tx.asset.findUniqueOrThrow({ where: { id }, include: { disposal: true } });
    if (a.status !== "DISPOSED" || !a.disposal) throw new Error("Este ativo não está baixado.");
    await anularLancamento(tx, a.disposal.journalId);
    await tx.assetDisposal.delete({ where: { id: a.disposal.id } });
    const { disposal, ...antes } = a;
    const depois = await tx.asset.update({ where: { id }, data: { status: "REGISTERED", accumulated: { decrement: disposal.depreciation } } });
    await registrar(tx, { entity: "Asset", entityId: id, action: "STATUS", before: { ...antes, disposal }, after: depois, summary: "Baixa desfeita" });
  });
}

export interface TipoInput {
  name: string;
  assetAccountId: string;
  accumulatedAccountId: string;
  expenseAccountId: string;
  method: Metodo;
  rate: number | null;
  lifeMonths: number | null;
  averaging: Rateio;
}

const tipoSchema = z.object({
  name: z.string().trim().max(...lim("nome", "Nome")).min(2, "Informe o nome do tipo."),
  assetAccountId: z.string().max(...lim("id", "Conta do imobilizado")).min(1, "Escolha a conta do imobilizado."),
  accumulatedAccountId: z.string().max(...lim("id", "Conta de depreciação acumulada")).min(1, "Escolha a conta de depreciação acumulada."),
  expenseAccountId: z.string().max(...lim("id", "Conta de despesa de depreciação")).min(1, "Escolha a conta de despesa de depreciação."),
  method: z.enum(METODOS),
  rate: z.number().positive("A taxa deve ser maior que zero.").max(100, "A taxa vai até 100% ao ano.").nullable(),
  lifeMonths: z.number().int().positive("A vida útil deve ser maior que zero.").nullable(),
  averaging: z.enum(RATEIOS),
});

/** Cria ou altera um tipo de ativo, conferindo o grupo de cada conta. */
export async function salvarTipo(input: TipoInput, id?: string): Promise<string> {
  const v = tipoSchema.parse(input);
  if ((v.method === "STRAIGHT_LINE" || v.method.startsWith("DECLINING")) && !v.rate && !v.lifeMonths) throw new Error("Informe a vida útil ou taxa anual de depreciação.");
  const contas = new Map((await prisma.account.findMany({ where: { id: { in: [v.assetAccountId, v.accumulatedAccountId, v.expenseAccountId] } } })).map((a) => [a.id, a]));
  if (contas.get(v.assetAccountId)?.type !== "FIXED_ASSET") throw new Error("A conta do ativo precisa ser do grupo Imobilizado.");
  if (contas.get(v.accumulatedAccountId)?.type !== "FIXED_ASSET") throw new Error("A depreciação acumulada precisa ser uma conta redutora do grupo Imobilizado.");
  if (!["EXPENSE", "DIRECT_COST"].includes(contas.get(v.expenseAccountId)?.type ?? "")) throw new Error("A conta de despesa de depreciação precisa ser de despesa.");
  const repetido = await prisma.assetType.findUnique({ where: { name: v.name } });
  if (repetido && repetido.id !== id) throw new Error("Já existe um tipo de ativo com este nome.");
  return prisma.$transaction(async (tx) => {
    if (id) {
      const antes = await tx.assetType.findUniqueOrThrow({ where: { id } });
      const depois = await tx.assetType.update({ where: { id }, data: v });
      await registrar(tx, { entity: "AssetType", entityId: id, action: "UPDATE", before: antes, after: depois });
      return id;
    }
    const t = await tx.assetType.create({ data: v });
    await registrar(tx, { entity: "AssetType", entityId: t.id, action: "CREATE", after: t });
    return t.id;
  });
}

// ---------- Importação CSV (X17) ----------

export interface LinhaImportada {
  nome: string;
  numero: string;
  tipo: string;
  data: Date;
  custo: number;
  residual: number | null;
  metodo: string;
  taxa: number | null;
  vida: number | null;
  rateio: string;
  acumulada: number | null;
}

/** Colunas do CSV de ativos, com os nomes alternativos aceitos no cabeçalho. */
export const CAMPOS_IMPORTACAO: CampoCsv[] = [
  { chave: "nome", apelidos: ["ativo", "name"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "numero", apelidos: ["número", "number", "código"], limite: LIMITES.referencia },
  { chave: "tipo", apelidos: ["tipo de ativo", "type"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "data", apelidos: ["data da compra", "compra", "início"], obrigatorio: true, tipo: "data" },
  { chave: "custo", apelidos: ["valor", "valor de compra"], obrigatorio: true, tipo: "dinheiro" },
  { chave: "residual", apelidos: ["valor residual"], tipo: "dinheiro" },
  { chave: "metodo", apelidos: ["método", "método de depreciação"], limite: LIMITES.nome },
  { chave: "taxa", apelidos: ["taxa anual", "taxa (%)"], tipo: "numero" },
  { chave: "vida", apelidos: ["vida útil", "vida útil (meses)", "meses"], tipo: "numero" },
  { chave: "rateio", limite: LIMITES.nome },
  { chave: "acumulada", apelidos: ["depreciação acumulada", "acumulada inicial"], tipo: "dinheiro" },
];

const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Aceita o código (STRAIGHT_LINE) ou o rótulo da tela ("Linha reta"). */
function lerOpcao<T extends string>(texto: string, codigos: readonly T[], rotulos: Record<T, string>): T | null {
  const t = semAcento(texto).replace(/_/g, " ");
  return codigos.find((c) => semAcento(c).replace(/_/g, " ") === t || semAcento(rotulos[c]) === t) ?? null;
}

/**
 * Configuração do importador: tipos por nome, número sem repetir, acumulada só com a data de início
 * da empresa definida (é a depreciação anterior a ela, já no saldo inicial). Importa já registrado.
 */
export async function configImportacaoAtivos(): Promise<ConfigImportacao<LinhaImportada>> {
  const [tipos, company, numeros] = await Promise.all([
    prisma.assetType.findMany(),
    prisma.company.findFirst({ select: { assetStartDate: true } }),
    prisma.asset.findMany({ select: { number: true } }),
  ]);
  const porNome = new Map(tipos.map((t) => [semAcento(t.name), t]));
  const existentes = new Set(numeros.map((n) => n.number));
  const inicio = company?.assetStartDate ?? null;

  const montar = (l: LinhaImportada) => {
    const tipo = porNome.get(semAcento(l.tipo))!;
    const metodo = l.metodo ? lerOpcao(l.metodo, METODOS, METODO_LABEL) : (tipo.method as Metodo);
    const rateio = l.rateio ? lerOpcao(l.rateio, RATEIOS, RATEIO_LABEL) : (tipo.averaging as Rateio);
    const proprio = l.taxa !== null || l.vida !== null;
    return { tipo, metodo, rateio, rate: proprio ? l.taxa : tipo.rate, lifeMonths: proprio ? l.vida : tipo.lifeMonths };
  };

  return {
    campos: CAMPOS_IMPORTACAO,
    validar: (l, _linha, anteriores) => {
      if (!porNome.has(semAcento(l.tipo))) return { campo: "tipo", mensagem: `Tipo não encontrado: ${l.tipo}.` };
      const erros: { campo: string; mensagem: string }[] = [];
      const m = montar(l);
      if (l.metodo && !m.metodo) erros.push({ campo: "metodo", mensagem: `Método não reconhecido: ${l.metodo}.` });
      if (l.rateio && !m.rateio) erros.push({ campo: "rateio", mensagem: `Rateio não reconhecido: ${l.rateio}. Use Mês cheio ou Dias corridos.` });
      if (l.custo <= 0) erros.push({ campo: "custo", mensagem: "O custo precisa ser maior que zero." });
      const residual = l.residual ?? 0;
      if (residual > l.custo) erros.push({ campo: "residual", mensagem: "O residual não pode passar do custo." });
      if (l.vida !== null && (!Number.isInteger(l.vida) || l.vida <= 0)) erros.push({ campo: "vida", mensagem: "A vida útil é um número inteiro de meses." });
      if (m.metodo && m.metodo !== "NONE" && m.metodo !== "FULL_PURCHASE" && !m.rate && !m.lifeMonths) erros.push({ campo: "vida", mensagem: "Informe a vida útil ou a taxa." });
      if (l.numero && (existentes.has(l.numero) || anteriores.some((a) => a.numero === l.numero))) erros.push({ campo: "numero", mensagem: `Já existe o ativo ${l.numero}.` });
      if (l.acumulada) {
        if (!inicio) erros.push({ campo: "acumulada", mensagem: "Defina a data de início da depreciação em Configurações antes de importar acumulada." });
        else if (l.data >= dateOnly(inicio)) erros.push({ campo: "acumulada", mensagem: `Acumulada só para ativo com início antes de ${formatDate(inicio)}.` });
        if (l.acumulada > l.custo - residual) erros.push({ campo: "acumulada", mensagem: "A acumulada não pode passar do valor depreciável (custo − residual)." });
      }
      return erros;
    },
    gravar: async (tx, linhas) => {
      for (const l of linhas) {
        const m = montar(l);
        const number = l.numero || (await nextNumber(tx, "ASSET"));
        const a = await tx.asset.create({
          data: {
            number,
            name: l.nome,
            typeId: m.tipo.id,
            purchaseDate: l.data,
            startDate: l.data,
            purchasePrice: l.custo,
            residual: l.residual ?? 0,
            method: m.metodo!,
            rate: m.rate,
            lifeMonths: m.lifeMonths,
            averaging: m.rateio!,
            accumulated: l.acumulada ?? 0,
            status: "REGISTERED",
          },
        });
        await registrar(tx, { entity: "Asset", entityId: a.id, action: "CREATE", after: a, summary: l.acumulada ? `Importado com acumulada de ${formatBRL(l.acumulada)}` : "Importado" });
      }
      return linhas.length === 1 ? "1 ativo importado." : `${linhas.length} ativos importados.`;
    },
  };
}
