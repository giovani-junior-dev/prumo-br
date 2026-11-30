// PDF de documento no tema [V17], com logo da empresa e QR Code Pix [V28]. Usado pela rota de PDF,
// pela página pública (/p/[token]/pdf), pelo envio por e-mail e pela prévia dos temas.
import { prisma, type Tx } from "@/lib/db";
import { documentToPdf, type PdfDocInput } from "@/lib/exportar";
import { lerLogo } from "@/lib/logo";
import { addDays, formatDate, today } from "@/lib/contabil/datas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { displayStatus, statusLabel, type DocType } from "@/lib/contabil/status";
import { DOC_META } from "@/lib/servicos/documentos";

// fiscal-reforma (R3, R4): bloco informativo do PDF, sem mudar o total a pagar.
const REFORMA_SIMULADO = "Valores simulados com alíquotas nominais informadas pela empresa.";
const REFORMA_TITULO = "Tributos da reforma (informativo)";

/** Bloco "Tributos da reforma (informativo)" quando o documento tem cálculo (CALCULADO, SIMULADO ou PARCIAL). */
function blocoReforma(d: { reformaEstado: string; reformaCBS: number; reformaIBS: number; reformaIS: number }, reformaAtiva: boolean): string | null {
  if (!reformaAtiva || !["CALCULADO", "SIMULADO", "PARCIAL"].includes(d.reformaEstado)) return null;
  const valores = `CBS ${formatBRL(d.reformaCBS)} · IBS ${formatBRL(d.reformaIBS)} · IS ${formatBRL(d.reformaIS)}`;
  const selo = d.reformaEstado === "SIMULADO" ? `Simulado — ${REFORMA_SIMULADO} ` : "";
  return `${selo}${REFORMA_TITULO}: ${valores}`.trim();
}
import { garantirTemaPadrao, temaDoDocumento } from "./temas";
import { pagamentoDoDocumento } from "./pagamento-documento";
import { boletoDoDocumento } from "@/lib/servicos/boletos";
import { observacaoDoRateio } from "@/lib/contabil/projetos";

/** Impostos por componente, somados por rótulo ("ISS 5%"). */
function impostosPorComponente(lines: { taxAmount: number; taxRate: { components: { name: string; rate: number }[] } | null }[]) {
  const taxes = new Map<string, number>();
  lines.forEach((l) => {
    const comps = l.taxRate?.components ?? [];
    const r = comps.reduce((s, x) => s + x.rate, 0);
    comps.forEach((x) => {
      const k = `${x.name} ${x.rate.toLocaleString("pt-BR")}%`;
      taxes.set(k, (taxes.get(k) ?? 0) + (r ? Math.round((l.taxAmount * x.rate) / r) : 0));
    });
  });
  return [...taxes.entries()].map(([label, amount]) => ({ label, amount }));
}

/** Dados do PDF de um documento, no tema dele. */
export async function dadosPdf(id: string, tx: Tx = prisma): Promise<PdfDocInput | null> {
  const d = await tx.document.findUnique({ where: { id }, include: { contact: true, lines: { orderBy: { position: "asc" }, include: { taxRate: { include: { components: true } } } } } });
  if (!d) return null;
  const c = await tx.company.findFirstOrThrow();
  const tema = await temaDoDocumento(d.themeId, tx);
  const type = d.type as DocType;
  const venda = DOC_META[type].isSale;
  const pagamento = await pagamentoDoDocumento(d, tx);
  const pix = pagamento?.tipo === "ASAAS" ? (pagamento.png && pagamento.pixPayload ? { payload: pagamento.pixPayload, png: pagamento.png } : null) : pagamento ? { payload: pagamento.payload, png: pagamento.png } : null;
  const blocoBoleto =
    pagamento?.tipo === "ASAAS"
      ? { boleto: null, boletoAviso: pagamento.linhaDigitavel ? `Boleto: ${pagamento.linhaDigitavel}` : undefined }
      : await boletoDoPdf(d, tx); // spec 13 [Z2, C1]
  return {
    title: DOC_META[type].label,
    number: d.number,
    status: statusLabel(type, displayStatus(d, today())).label,
    company: { name: c.legalName, cnpj: c.cnpj, address: `${c.address} · ${c.city}/${c.state} · CEP ${c.zip}`, email: c.email, phone: c.phone, color: tema.color, footer: tema.footer, paymentInfo: venda ? tema.paymentInfo : "" },
    contact: { name: d.contact.name, document: d.contact.document, address: [d.contact.billingStreet, d.contact.billingCity, d.contact.billingState, d.contact.billingZip].filter(Boolean).join(", "), email: d.contact.email },
    issueDate: formatDate(d.issueDate),
    dueDate: formatDate(d.dueDate),
    dueLabel: type === "QUOTE" ? "Validade" : type === "PURCHASE_ORDER" ? "Entrega" : "Vencimento",
    reference: d.reference,
    lines: d.lines.map((l) => ({ description: l.description, quantity: l.quantity.toLocaleString("pt-BR"), unitPrice: l.unitPrice, discount: l.discountPct ? `${l.discountPct.toLocaleString("pt-BR")}%` : "", taxAmount: l.taxAmount, amount: l.lineAmount })),
    subtotal: d.subtotal,
    taxes: impostosPorComponente(d.lines),
    total: d.total,
    paid: d.amountPaid,
    due: d.amountDue,
    terms: d.terms || (venda ? tema.terms : ""),
    observacao: [observacaoDoRateio(d), blocoReforma(d, c.reformaAtiva)].filter(Boolean).join(" · "), // H3 + fiscal-reforma
    // fiscal-reforma: valores informativos, o total a pagar não muda
    inclusive: d.taxMode === "INCLUSIVE",
    tema: { layout: tema.layout, font: tema.font, showTaxColumn: tema.showTaxColumn },
    logo: tema.showLogo ? await lerLogo() : null, // spec 03
    pix,
    ...blocoBoleto,
    aviso: d.status === "VOIDED" ? "DOCUMENTO ANULADO" : undefined,
  };
}

/** Spec 13 [C1]: ficha do boleto registrado, ou o aviso de que aguarda o registro. */
async function boletoDoPdf(d: Parameters<typeof boletoDoDocumento>[0], tx: Tx) {
  const b = await boletoDoDocumento(d, tx);
  return { boleto: b?.ficha ?? null, boletoAviso: b?.aviso || undefined };
}

export async function pdfDoDocumento(id: string, tx: Tx = prisma): Promise<Uint8Array> {
  const dados = await dadosPdf(id, tx);
  if (!dados) throw new Error("Documento não encontrado.");
  return documentToPdf(dados);
}

/** Prévia do tema com dados de exemplo e a data de hoje. */
export async function pdfDePrevia(themeId: string): Promise<Uint8Array> {
  const [c, tema] = await Promise.all([prisma.company.findFirstOrThrow(), prisma.documentTheme.findUnique({ where: { id: themeId } }).then((t) => t ?? garantirTemaPadrao())]);
  const hoje = today();
  const seq = await prisma.sequence.findUnique({ where: { type: "INVOICE" } });
  return documentToPdf({
    title: "Fatura",
    number: `${seq?.prefix ?? "FAT"}-0001`,
    status: "Prévia do tema",
    company: { name: c.legalName, cnpj: c.cnpj, address: `${c.address} · ${c.city}/${c.state} · CEP ${c.zip}`, email: c.email, phone: c.phone, color: tema.color, footer: tema.footer, paymentInfo: tema.paymentInfo },
    contact: { name: "Cliente Exemplo Ltda.", document: "00.000.000/0001-00", address: "Rua do Exemplo, 100, São Paulo, SP", email: "financeiro@cliente.example" },
    issueDate: formatDate(hoje),
    dueDate: formatDate(addDays(hoje, c.invoiceTerms)),
    dueLabel: "Vencimento",
    reference: "Pedido 123",
    lines: [
      { description: "Consultoria em processos financeiros", quantity: "8", unitPrice: 18_000, discount: "", taxAmount: 12_384, amount: 144_000 },
      { description: "Treinamento da equipe (meio período)", quantity: "1", unitPrice: 95_000, discount: "10%", taxAmount: 7_354, amount: 85_500 },
    ],
    subtotal: 229_500,
    taxes: [{ label: "ISS 5%", amount: 11_475 }, { label: "PIS 0,65%", amount: 1_492 }, { label: "COFINS 3%", amount: 6_885 }],
    total: 249_352,
    paid: 0,
    due: 249_352,
    terms: tema.terms,
    inclusive: false,
    tema: { layout: tema.layout, font: tema.font, showTaxColumn: tema.showTaxColumn },
    logo: tema.showLogo ? await lerLogo() : null, // spec 03
  });
}
