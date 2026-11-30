// Página pública do documento [V22, V28]: sem login, no tema do documento, com PDF, Pix e boleto (spec 13).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileDown } from "lucide-react";
import { prisma } from "@/lib/db";
import { abrirLink } from "@/lib/servicos/link-publico";
import { DOC_META } from "@/lib/servicos/documentos";
import { temaDoDocumento, FONTE_CSS } from "@/lib/documentos/temas";
import { lerLogo } from "@/lib/logo";
import { pagamentoDoDocumento } from "@/lib/documentos/pagamento-documento";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { observacaoDoRateio } from "@/lib/contabil/projetos";
import { formatDate, today } from "@/lib/contabil/datas";
import { displayStatus, statusLabel, type DocType } from "@/lib/contabil/status";
import { PixCopiaECola } from "./pix";
import { BoletoPublico } from "./boleto";
import { boletoDoDocumento } from "@/lib/servicos/boletos";
import { barrasI25 } from "@/lib/contabil/boleto";

export const metadata: Metadata = { title: "Documento", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function DocumentoPublico({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const aberto = await abrirLink(token);
  if (!aberto) notFound();
  const { doc } = aberto;
  const type = doc.type as DocType;
  const meta = DOC_META[type];
  const [c, tema] = await Promise.all([prisma.company.findFirstOrThrow(), temaDoDocumento(doc.themeId)]);
  const logo = tema.showLogo ? await lerLogo() : null; // spec 03
  const logoSrc = logo ? `data:${logo.mime};base64,${Buffer.from(logo.bytes).toString("base64")}` : null;
  const anulado = doc.status === "VOIDED";
  const pagamento = anulado ? null : await pagamentoDoDocumento(doc, prisma);
  const asaas = pagamento?.tipo === "ASAAS" ? pagamento : null;
  const pix = asaas ? (asaas.png && asaas.pixPayload ? { payload: asaas.pixPayload, png: asaas.png } : null) : pagamento?.tipo === "PIX" ? { payload: pagamento.payload, png: pagamento.png } : null;
  const cobranca = anulado || asaas ? null : await boletoDoDocumento(doc, prisma); // spec 13 [Z2, C1]
  const boleto = cobranca?.ficha ?? null;
  const asaasUrl = asaas && /^https?:\/\//i.test(asaas.invoiceUrl) ? asaas.invoiceUrl : "";
  const moderno = tema.layout === "MODERNO";
  const compacto = tema.layout === "COMPACTO";
  const status = statusLabel(type, displayStatus(doc, today())).label;
  const comImposto = tema.showTaxColumn;

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8" style={{ fontFamily: FONTE_CSS[tema.font] }}>
      <div className={`mx-auto max-w-3xl overflow-hidden rounded-lg bg-white shadow-sm ${compacto ? "text-[12.5px]" : "text-[14px]"}`}>
        {moderno ? (
          <header className="flex items-center justify-between gap-4 px-6 py-6 text-white" style={{ background: tema.color }}>
            {logoSrc ? <img src={logoSrc} alt={c.name} className="max-h-14 max-w-[180px] rounded bg-white/90 p-1" /> : <span className="text-lg font-semibold">{c.name}</span>}
            <div className="text-right">
              <p className="text-2xl font-bold uppercase tracking-wide">{meta.label}</p>
              <p className="opacity-90">
                Nº {doc.number} · {status}
              </p>
            </div>
          </header>
        ) : (
          <>
            <div className={compacto ? "h-1" : "h-2"} style={{ background: tema.color }} />
            <header className="flex flex-wrap items-start justify-between gap-4 px-6 pt-5">
              <div>
                {logoSrc && <img src={logoSrc} alt={c.name} className="mb-2 max-h-12 max-w-[160px]" />}
                <p className="text-2xl font-bold uppercase" style={{ color: tema.color }}>
                  {meta.label}
                </p>
                <p className="font-semibold">Nº {doc.number}</p>
                <p className="text-slate-500">{status}</p>
              </div>
              <div className="text-right text-slate-600">
                <p className="font-semibold text-slate-900">{c.legalName}</p>
                <p>CNPJ {c.cnpj}</p>
                <p>
                  {c.city}/{c.state}
                </p>
              </div>
            </header>
          </>
        )}

        {anulado ? (
          <section className="px-6 py-10 text-center">
            <p className="text-lg font-semibold text-rose-700">Este documento foi anulado.</p>
            <p className="mt-1 text-slate-600">Ele não tem mais valor de cobrança. Em caso de dúvida, fale com {c.name} pelo e-mail {c.email}.</p>
          </section>
        ) : (
          <>
            <section className="grid gap-4 px-6 py-5 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <p className="text-[11px] font-semibold uppercase text-slate-500">Para</p>
                <p className="font-semibold">{doc.contact.name}</p>
                {doc.contact.document && <p className="text-slate-500">CPF/CNPJ {doc.contact.document}</p>}
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-slate-500">Emissão</p>
                <p>{formatDate(doc.issueDate)}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-slate-500">{type === "QUOTE" ? "Validade" : "Vencimento"}</p>
                <p>{formatDate(doc.dueDate) || "—"}</p>
              </div>
            </section>
            <div className="overflow-x-auto px-6">
              <table className="w-full">
                <thead>
                  <tr className="border-y text-left text-[12px] text-slate-500">
                    <th className="py-2 pr-2 font-semibold">Descrição</th>
                    <th className="py-2 pr-2 text-right font-semibold">Qtd.</th>
                    <th className="py-2 pr-2 text-right font-semibold">Preço</th>
                    {comImposto && <th className="py-2 pr-2 text-right font-semibold">Imposto</th>}
                    <th className="py-2 text-right font-semibold">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {doc.lines.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className={`${compacto ? "py-1" : "py-2"} whitespace-pre-line pr-2`}>{l.description}</td>
                      <td className="pr-2 text-right tabular-nums">{l.quantity.toLocaleString("pt-BR")}</td>
                      <td className="pr-2 text-right tabular-nums">{formatBRL(l.unitPrice)}</td>
                      {comImposto && <td className="pr-2 text-right tabular-nums">{formatBRL(l.taxAmount)}</td>}
                      <td className="text-right tabular-nums">{formatBRL(l.lineAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <section className="flex justify-end px-6 py-4">
              <div className="w-full max-w-xs space-y-1">
                <p className="flex justify-between">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="tabular-nums">{formatBRL(doc.subtotal)}</span>
                </p>
                {doc.taxTotal > 0 && (
                  <p className="flex justify-between">
                    <span className="text-slate-600">{doc.taxMode === "INCLUSIVE" ? "Impostos inclusos" : "Impostos"}</span>
                    <span className="tabular-nums">{formatBRL(doc.taxTotal)}</span>
                  </p>
                )}
                <p className="flex justify-between border-t pt-1 text-lg font-bold">
                  <span>Total</span>
                  <span className="tabular-nums">{formatBRL(doc.total)}</span>
                </p>
                {doc.amountPaid > 0 && (
                  <p className="flex justify-between font-semibold" style={{ color: tema.color }}>
                    <span>Saldo devido</span>
                    <span className="tabular-nums">{formatBRL(doc.amountDue)}</span>
                  </p>
                )}
              </div>
            </section>
            {(doc.terms || tema.terms) && <p className="whitespace-pre-line border-t px-6 py-3 text-slate-600">{doc.terms || tema.terms}</p>}
            {observacaoDoRateio(doc) && <p className="border-t px-6 py-2 text-[12px] text-slate-500">{observacaoDoRateio(doc)}</p>}
            {meta.isSale && tema.paymentInfo && (
              <section className="mx-6 mb-4 rounded-md bg-slate-50 px-4 py-3">
                <p className="text-[12px] font-semibold uppercase" style={{ color: tema.color }}>
                  Como pagar
                </p>
                <p className="whitespace-pre-line text-slate-700">{tema.paymentInfo}</p>
              </section>
            )}
            {cobranca?.aviso && <p className="mx-6 mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">{cobranca.aviso}</p>}
            {(pix || boleto) && (
              <div className={pix && boleto ? "grid gap-0 lg:grid-cols-2" : ""}>
                {pix && <PixCopiaECola payload={pix.payload} qr={`data:image/png;base64,${Buffer.from(pix.png).toString("base64")}`} cor={tema.color} valor={formatBRL(doc.amountDue)} />}
                {boleto && <BoletoPublico linha={boleto.linhaDigitavel} barras={barrasI25(boleto.codigoBarras)} cor={tema.color} valor={formatBRL(boleto.valor)} vencimento={boleto.vencimento} banco={`${boleto.bancoNome} (${boleto.banco})`} />}
              </div>
            )}
            {asaas && (asaas.linhaDigitavel || asaasUrl) && (
              <section className="mx-6 mb-5 space-y-3 rounded-md border px-4 py-4">
                {asaas.linhaDigitavel && (
                  <p className="break-all font-mono text-[12.5px] text-slate-800" aria-label="Linha digitável do boleto">
                    Boleto: {asaas.linhaDigitavel}
                  </p>
                )}
                {asaasUrl && (
                  <a
                    href={asaasUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium text-white"
                    style={{ background: tema.color }}
                  >
                    Pagar pelo Asaas
                  </a>
                )}
              </section>
            )}
          </>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t bg-slate-50 px-6 py-3 text-[12.5px] text-slate-500">
          <span>{tema.footer || `${c.name} · ${c.email}`}</span>
          {!anulado && (
            <a href={`/p/${token}/pdf`} className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium text-white" style={{ background: tema.color }}>
              <FileDown className="size-4" /> Baixar PDF
            </a>
          )}
        </footer>
      </div>
    </main>
  );
}
