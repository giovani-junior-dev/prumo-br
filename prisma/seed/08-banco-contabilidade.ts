/* Seed da spec 08 (banco, documentos e contabilidade). Chamado por uma linha no fim de prisma/seed.ts
 * (seed completo; o --minimo dos testes não passa por aqui). Limpa as próprias tabelas antes.
 * Grava com usuários do seed no contexto, para o painel de auditoria e o histórico terem nomes reais.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { prisma } from "../../src/lib/db";
import { paraWinAnsi } from "../../src/lib/pdf-texto";
import { comUsuario } from "../../src/lib/contexto";
import { addDays, dateOnly, today } from "../../src/lib/contabil/datas";
import { salvarRegra } from "../../src/lib/servicos/regras-bancarias";
import { criarPasta, enviarParaCaixa, arquivarDocumento } from "../../src/lib/servicos/documentos-recebidos";
import { salvarRecorrente } from "../../src/lib/servicos/lancamentos-recorrentes";
import { excluirLinhaExtrato } from "../../src/lib/servicos/banco";
import { reclassificar } from "../../src/lib/servicos/reclassificar";

const D = (offset: number) => dateOnly(addDays(today(), offset));

async function pdf(titulo: string, linhas: string[]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(paraWinAnsi(titulo), { x: 30, y: 250, size: 16, font });
  linhas.forEach((l, i) => page.drawText(paraWinAnsi(l), { x: 30, y: 215 - i * 18, size: 11, font }));
  return doc.save();
}

export async function seedBancoContabilidade() {
  await prisma.$transaction([prisma.bankRule.deleteMany(), prisma.recurringJournal.deleteMany(), prisma.inboxFolder.deleteMany()]);
  const [admin, fin] = await Promise.all([prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } }), prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })]);
  const comAdmin = <T>(fn: () => Promise<T>) => comUsuario({ id: admin.id, name: admin.name, role: "ADMIN" }, fn);
  const comFin = <T>(fn: () => Promise<T>) => comUsuario({ id: fin.id, name: fin.name, role: "FINANCEIRO" }, fn);
  const conta = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;
  const [movimento, aplicacao] = await Promise.all([
    prisma.bankAccount.findFirstOrThrow({ where: { account: { code: "1.1.01" } } }),
    prisma.bankAccount.findFirstOrThrow({ where: { account: { code: "1.1.02" } } }),
  ]);

  // ---------- Regras bancárias (casam com linhas pendentes do extrato do seed) ----------
  await comFin(async () => {
    await salvarRegra({
      name: "Tarifas do banco",
      kind: "SPEND",
      bankAccountId: movimento.id,
      matchMode: "ALL",
      conditions: [{ campo: "favorecido", op: "contem", valor: "tarifa" }],
      contactId: null,
      reference: "{favorecido}",
      lines: [{ accountId: await conta("6.1.02"), descricao: "Tarifa bancária", percentual: 100 }],
      transferBankAccountId: null,
    });
    await salvarRegra({
      name: "Telefonia: escritório e internet",
      kind: "SPEND",
      bankAccountId: null,
      matchMode: "ANY",
      conditions: [
        { campo: "favorecido", op: "contem", valor: "telefonia" },
        { campo: "favorecido", op: "contem", valor: "vox" },
      ],
      contactId: null,
      reference: "Telefonia · {favorecido}",
      lines: [
        { accountId: await conta("6.1.09"), descricao: "Telefone", percentual: 70 },
        { accountId: await conta("6.1.08"), descricao: "Internet", percentual: 30 },
      ],
      transferBankAccountId: null,
    });
    await salvarRegra({
      name: "Estacionamento",
      kind: "SPEND",
      bankAccountId: null,
      matchMode: "ALL",
      conditions: [
        { campo: "favorecido", op: "comeca", valor: "estacionamento" },
        { campo: "valor", op: "menor", valor: "50,00" },
      ],
      contactId: null,
      reference: "{favorecido}",
      lines: [{ accountId: await conta("6.1.05"), descricao: "Estacionamento", percentual: 100 }],
      transferBankAccountId: null,
    });
    await salvarRegra({
      name: "Aplicação automática",
      kind: "TRANSFER",
      bankAccountId: movimento.id,
      matchMode: "ALL",
      conditions: [{ campo: "favorecido", op: "contem", valor: "conta aplicacao" }],
      contactId: null,
      reference: "",
      lines: [],
      transferBankAccountId: aplicacao.id,
    });
  });

  // ---------- Caixa de documentos ----------
  await comFin(async () => {
    const [boleto, recibo, nota, antigo] = await Promise.all([
      pdf("Boleto de cobrança", ["Fornecedor: Gráfica Rápida", "Vencimento: próximo dia 10", "Valor: R$ 380,00"]),
      pdf("Recibo", ["Estacionamento Zona Azul", "Valor: R$ 12,00"]),
      pdf("Nota fiscal de serviço", ["Prestador: Limpeza Brilho Serviços", "Valor: R$ 650,00"]),
      pdf("Comprovante antigo", ["Pagamento já lançado em outubro"]),
    ]);
    await enviarParaCaixa([
      { nome: "boleto-grafica-rapida.pdf", bytes: boleto, descricao: "De: cobranca@graficarapida.example · Assunto: Boleto de novembro" },
      { nome: "recibo-estacionamento.pdf", bytes: recibo },
    ]);
    const p = await criarPasta("Notas fiscais");
    await enviarParaCaixa([{ nome: "nfse-limpeza-brilho.pdf", bytes: nota }], p.name);
    await criarPasta("Contratos");
    const [arq] = await enviarParaCaixa([{ nome: "comprovante-outubro.pdf", bytes: antigo }]);
    await arquivarDocumento(arq.id);
  });

  // ---------- Lançamentos recorrentes ----------
  await comAdmin(async () => {
    const depreciacao = await conta("6.1.14");
    const imobilizado = await prisma.account.findFirst({ where: { type: "FIXED_ASSET" }, orderBy: { code: "desc" } });
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    await salvarRecorrente({
      narration: "Depreciação mensal de equipamentos",
      frequency: "MENSAL",
      nextRunDate: dateOnly(new Date(Date.UTC(today().getUTCFullYear(), today().getUTCMonth() + 1, 0, 12))),
      endDate: null,
      autoPost: false,
      lines: [
        { accountId: depreciacao, debit: 18_000, credit: 0, description: "Depreciação" },
        { accountId: imobilizado?.id ?? lucros.id, debit: 0, credit: 18_000, description: "Depreciação acumulada" },
      ],
    });
    await salvarRecorrente({
      narration: "Provisão de férias",
      frequency: "MENSAL",
      nextRunDate: D(10),
      endDate: D(370),
      autoPost: true,
      lines: [
        { accountId: await conta("6.1.11"), debit: 45_000, credit: 0, description: "Provisão de férias" },
        { accountId: lucros.id, debit: 0, credit: 45_000, description: "Provisão de férias" },
      ],
    });
  });

  // ---------- Histórico: linha do extrato excluída e reclassificação ----------
  await comFin(async () => {
    const duplicada = await prisma.statementLine.create({ data: { bankAccountId: movimento.id, date: D(-5), payee: "Mercadinho 7 Dias (duplicada)", amount: -600, importBatch: "seed" } });
    await excluirLinhaExtrato(duplicada.id);
  });
  await comAdmin(async () => {
    // Marca o centro de custo (rastreio 1) numa linha de despesa lançada direto no banco.
    const opcao = await prisma.trackingOption.findFirst({ where: { active: true, category: { active: true, position: 1 } }, orderBy: { name: "asc" } });
    const linha = await prisma.journalLine.findFirst({ where: { tracking1Id: null, account: { type: "EXPENSE", systemKey: null }, journal: { status: "POSTED", sourceType: "BANK" } }, orderBy: { journal: { date: "desc" } } });
    if (opcao && linha) await reclassificar([linha.id], { tracking1Id: opcao.id });
  });
}
