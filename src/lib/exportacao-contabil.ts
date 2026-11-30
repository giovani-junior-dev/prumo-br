// Exportação dos dados contábeis para o contador (spec 03, S14): um ZIP com CSVs do período
// (separador ;, UTF-8 com BOM, valores em reais com vírgula). Plano de contas, contatos e produtos
// saem inteiros; lançamentos, documentos e pagamentos, pela data dentro do período.
import { zipSync, strToU8 } from "fflate";
import { prisma } from "@/lib/db";
import { toCsv } from "@/lib/exportar";
import { formatDate } from "@/lib/contabil/datas";
import { isDebitNature } from "@/lib/contabil/razao";
import { TYPE_LABEL } from "@/lib/rotulos";

const simNao = (v: boolean) => (v ? "Sim" : "Não");
const numero = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 6 });

export const ARQUIVOS_EXPORTACAO = ["plano-de-contas.csv", "lancamentos.csv", "contatos.csv", "documentos.csv", "documentos-linhas.csv", "pagamentos.csv", "produtos.csv", "ativos.csv"] as const;

/** Monta o ZIP com os 8 CSVs do período [de, ate]. */
export async function gerarZipContabil(de: Date, ate: Date): Promise<Uint8Array> {
  const periodo = { gte: de, lte: ate };
  const [contas, linhas, contatos, documentos, pagamentos, produtos] = await Promise.all([
    prisma.account.findMany({ orderBy: { code: "asc" }, include: { taxRate: true } }),
    prisma.journalLine.findMany({
      where: { journal: { date: periodo, status: { not: "DRAFT" } } },
      include: { journal: true, account: true, contact: true },
      orderBy: [{ journal: { date: "asc" } }, { journalId: "asc" }],
    }),
    prisma.contact.findMany({ orderBy: { name: "asc" } }),
    prisma.document.findMany({ where: { issueDate: periodo }, include: { contact: true, lines: { orderBy: { position: "asc" }, include: { taxRate: true } } }, orderBy: [{ type: "asc" }, { number: "asc" }] }),
    prisma.payment.findMany({ where: { date: periodo }, include: { document: true, bankAccount: { include: { account: true } } }, orderBy: { date: "asc" } }),
    prisma.item.findMany({ orderBy: { code: "asc" } }),
  ]);
  const codigoConta = new Map(contas.map((a) => [a.id, a.code]));

  // Ativos: contas de imobilizado com o saldo até o fim do período (o cadastro de bens vem com a spec 09).
  const imobilizado = contas.filter((a) => a.type === "FIXED_ASSET");
  const saldos = await prisma.journalLine.groupBy({
    by: ["accountId"],
    where: { accountId: { in: imobilizado.map((a) => a.id) }, journal: { status: "POSTED", date: { lte: ate } } },
    _sum: { debit: true, credit: true },
  });
  const saldoDe = (id: string) => {
    const s = saldos.find((x) => x.accountId === id);
    return (s?._sum.debit ?? 0) - (s?._sum.credit ?? 0);
  };

  const csv: Record<(typeof ARQUIVOS_EXPORTACAO)[number], string> = {
    "plano-de-contas.csv": toCsv(
      ["Código", "Nome", "Tipo", "Natureza", "Descrição", "Conta do sistema", "Imposto padrão", "Arquivada"],
      contas.map((a) => [a.code, a.name, TYPE_LABEL[a.type] ?? a.type, isDebitNature(a.type) ? "Devedora" : "Credora", a.description, a.systemKey ?? "", a.taxRate?.name ?? "", simNao(a.archived)]),
    ),
    "lancamentos.csv": toCsv(
      ["Lançamento", "Número", "Data", "Histórico", "Origem", "Situação", "Conta", "Nome da conta", "Débito", "Crédito", "Descrição da linha", "Contato"],
      linhas.map((l) => [l.journalId, l.journal.number ?? "", formatDate(l.journal.date), l.journal.narration, l.journal.sourceType, l.journal.status, l.account.code, l.account.name, l.debit, l.credit, l.description, l.contact?.name ?? ""]),
    ),
    "contatos.csv": toCsv(
      ["Nome", "CPF/CNPJ", "Cliente", "Fornecedor", "Grupo", "E-mail", "Telefone", "Endereço", "Cidade", "UF", "CEP", "Prazo (dias)", "Arquivado"],
      contatos.map((c) => [c.name, c.document, simNao(c.isCustomer), simNao(c.isSupplier), c.group ?? "", c.email, c.phone, c.billingStreet, c.billingCity, c.billingState, c.billingZip, c.paymentTerms === null ? "" : String(c.paymentTerms), simNao(c.archived)]),
    ),
    "documentos.csv": toCsv(
      ["Tipo", "Número", "Contato", "Emissão", "Vencimento", "Situação", "Moeda", "Cotação", "Subtotal", "Impostos", "Total", "Pago", "Saldo", "Referência"],
      documentos.map((d) => [d.type, d.number, d.contact.name, formatDate(d.issueDate), formatDate(d.dueDate), d.status, d.currency, numero(d.exchangeRate), d.subtotal, d.taxTotal, d.total, d.amountPaid, d.amountDue, d.reference]),
    ),
    "documentos-linhas.csv": toCsv(
      ["Tipo", "Número", "Linha", "Descrição", "Quantidade", "Preço unitário", "Desconto (%)", "Conta", "Imposto", "Valor do imposto", "Valor da linha"],
      documentos.flatMap((d) =>
        d.lines.map((l) => [d.type, d.number, String(l.position + 1), l.description, numero(l.quantity), l.unitPrice, numero(l.discountPct), l.accountId ? (codigoConta.get(l.accountId) ?? "") : "", l.taxRate?.name ?? "", l.taxAmount, l.lineAmount]),
      ),
    ),
    "pagamentos.csv": toCsv(
      ["Data", "Documento", "Tipo", "Conta bancária", "Valor (moeda do documento)", "Moeda", "Referência", "Lançamento"],
      pagamentos.map((p) => [formatDate(p.date), p.document.number, p.document.type, `${p.bankAccount.account.code} ${p.bankAccount.account.name}`, p.amount, p.document.currency, p.reference, p.journalId]),
    ),
    "produtos.csv": toCsv(
      ["Código", "Nome", "Descrição", "Preço de custo", "Preço de venda", "Controla estoque", "Quantidade", "Ativo"],
      produtos.map((i) => [i.code, i.name, i.description, i.costPrice, i.salePrice, simNao(i.tracked), numero(i.quantityOnHand), simNao(i.active)]),
    ),
    "ativos.csv": toCsv(
      ["Conta", "Nome", "Saldo em " + formatDate(ate)],
      imobilizado.map((a) => [a.code, a.name, saldoDe(a.id)]),
    ),
  };
  return zipSync(Object.fromEntries(Object.entries(csv).map(([nome, texto]) => [nome, strToU8(texto)])));
}
