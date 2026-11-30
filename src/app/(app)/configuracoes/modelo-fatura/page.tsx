import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { formatSequence } from "@/lib/contabil/status";
import { addDays, formatDate, today } from "@/lib/contabil/datas";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarModelo } from "@/app/acoes/config";
import Link from "next/link";
import { garantirTemaPadrao } from "@/lib/documentos/temas";
import { LIMITES } from "@/lib/limites";

export const metadata = { title: "Modelo de fatura" };

const SEQ_LABEL: Record<string, string> = { INVOICE: "Faturas", CREDIT_NOTE: "Notas de crédito", QUOTE: "Orçamentos", PURCHASE_ORDER: "Pedidos de compra", BILL: "Contas a pagar" };

export default async function ModeloFatura() {
  const user = await exigirAdmin("/configuracoes");
  const admin = user.role === "ADMIN";
  const hoje = today();
  const [c, seqs, tema] = await Promise.all([prisma.company.findFirstOrThrow(), prisma.sequence.findMany({ where: { type: { in: Object.keys(SEQ_LABEL) } } }), garantirTemaPadrao()]);
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Modelo de fatura" />
      <Page className="grid gap-6 lg:grid-cols-[1fr_460px]">
        <ActionForm action={salvarModelo} className="card h-fit min-w-0 space-y-4 p-5">
          {!admin && <Alert tone="warning">Só administradores podem alterar o modelo.</Alert>}
          <fieldset disabled={!admin} className="space-y-4">
            <p className="rounded-md bg-slate-50 px-3 py-2 text-[12.5px] text-slate-600">
              Cor, fonte, layout, logo, rodapé e instruções de pagamento ficam nos{" "}
              <Link href="/configuracoes/temas" className="link">
                temas de documento
              </Link>
              . Padrão atual: {tema.name}.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Prazo padrão (dias)">
                <Input type="number" name="invoiceTerms" defaultValue={c.invoiceTerms} min={0} max={180} />
              </Field>
              <Field label="Impostos por padrão">
                <Select name="defaultTaxMode" defaultValue={c.defaultTaxMode}>
                  <option value="EXCLUSIVE">Por fora</option>
                  <option value="INCLUSIVE">Incluso no preço</option>
                  <option value="NONE">Sem impostos</option>
                </Select>
              </Field>
            </div>
            <div>
              <p className="field-label">Numeração automática (sequencial, sem reutilizar números)</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {seqs.map((sq) => (
                  <label key={sq.type} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
                    <span className="w-36 text-[13px] text-slate-700">{SEQ_LABEL[sq.type]}</span>
                    <Input name={`prefix_${sq.type}`} defaultValue={sq.prefix} className="h-7 w-20 uppercase" maxLength={LIMITES.prefixo} />
                    <span className="text-[12px] text-slate-500">próximo {formatSequence(sq.prefix, sq.next)}</span>
                  </label>
                ))}
              </div>
            </div>
            {admin && (
              <div className="flex justify-end border-t pt-3">
                <Submit>Salvar modelo</Submit>
              </div>
            )}
          </fieldset>
        </ActionForm>
        <div className="min-w-0 rounded-lg bg-brand-50 p-6">
          <div className="mx-auto max-w-sm rounded-md border bg-white p-5 text-[10px] shadow-sm">
            <div className="-mx-5 -mt-5 mb-4 h-1.5 rounded-t-md" style={{ background: tema.color }} />
            <div className="flex justify-between">
              <div>
                <p className="text-[15px] font-bold" style={{ color: tema.color }}>
                  FATURA
                </p>
                <p className="font-semibold">Nº {formatSequence(seqs.find((s) => s.type === "INVOICE")?.prefix ?? "FAT", 1)}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold">{c.legalName}</p>
                <p className="text-slate-500">CNPJ {c.cnpj}</p>
                <p className="text-slate-500">
                  {c.city}/{c.state}
                </p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-slate-500">
              <div>
                <p className="font-semibold">PARA</p>
                <p className="text-slate-800">Cliente Exemplo Ltda.</p>
              </div>
              <div>
                <p className="font-semibold">EMISSÃO</p>
                <p className="text-slate-800">{formatDate(hoje)}</p>
              </div>
              <div>
                <p className="font-semibold">VENCIMENTO</p>
                <p className="text-slate-800">
                  {formatDate(addDays(hoje, c.invoiceTerms))} <span className="text-slate-500">({c.invoiceTerms} dias)</span>
                </p>
              </div>
            </div>
            <div className="mt-4 border-y py-1 font-semibold text-slate-500">Descrição · Qtd. · Preço · Valor</div>
            {[1, 2].map((i) => (
              <div key={i} className="flex justify-between border-b py-1.5">
                <span className="h-2 w-32 rounded bg-slate-200" />
                <span className="h-2 w-12 rounded bg-slate-200" />
              </div>
            ))}
            <div className="ml-auto mt-3 w-36 space-y-1">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="h-2 w-10 rounded bg-slate-200" />
              </div>
              <div className="flex justify-between border-t pt-1 text-[12px] font-bold">
                <span>TOTAL</span>
                <span className="h-2.5 w-12 rounded bg-slate-300" />
              </div>
            </div>
            {tema.paymentInfo && <p className="mt-4 rounded bg-slate-50 p-2 text-slate-600">{tema.paymentInfo}</p>}
            {tema.footer && <p className="mt-3 text-slate-400">{tema.footer}</p>}
          </div>
          <p className="mt-3 text-center text-[12px] text-slate-600">Prévia: mostra onde cada informação aparece.</p>
        </div>
      </Page>
    </>
  );
}
