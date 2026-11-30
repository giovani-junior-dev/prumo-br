// Ações da spec 07 no detalhe de pedidos e contas a pagar: duplicar, marcar faturado, data planejada,
// quem aprova e comprovante ao fornecedor. As que gravam só aparecem para quem grava.
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { prisma } from "@/lib/db";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { ROTULO_TIPO_CREDITO, type TipoCredito } from "@/lib/contabil/creditos";
import { usarCreditoAcao } from "@/app/acoes/creditos";
import Link from "next/link";
import { faturaveisDoCliente } from "@/lib/servicos/faturaveis";
import { formatDate, toInput } from "@/lib/contabil/datas";
import { comprovanteAcao, dataPlanejadaAcao, duplicarPedidoAcao, marcarPedidoFaturadoAcao } from "@/app/acoes/compras";
import { aprovadorDoDocumento } from "@/lib/servicos/aprovacao";
import { Alert } from "@/components/ui/misc";

interface DocCompra {
  id: string;
  type: string;
  status: string;
  plannedPaymentDate: Date | null;
}

/** Pedido de compra [CP07, X14]: duplicar e marcar como faturado sem gerar conta. */
export function AcoesPedido({ doc }: { doc: DocCompra }) {
  if (doc.type !== "PURCHASE_ORDER") return null;
  return (
    <>
      <ActionButton action={duplicarPedidoAcao} fields={{ id: doc.id }}>
        Duplicar
      </ActionButton>
      {doc.status === "AUTHORISED" && (
        <ActionButton action={marcarPedidoFaturadoAcao} fields={{ id: doc.id }} confirm="Marcar este pedido como faturado sem gerar conta a pagar?">
          Marcar como faturado
        </ActionButton>
      )}
    </>
  );
}

/** Data planejada de pagamento da conta a pagar em aberto [X08]. */
export function DataPlanejada({ doc, write }: { doc: DocCompra; write: boolean }) {
  if (doc.type !== "BILL" || ["PAID", "VOIDED"].includes(doc.status)) return null;
  if (!write) return doc.plannedPaymentDate ? <p className="text-[13px] text-slate-600">Pagamento planejado para {formatDate(doc.plannedPaymentDate)}.</p> : null;
  return (
    <ActionForm action={dataPlanejadaAcao} className="card flex flex-wrap items-end gap-3 px-5 py-3">
      <input type="hidden" name="id" value={doc.id} />
      <label>
        <span className="field-label">Data planejada de pagamento</span>
        <Input type="date" name="plannedPaymentDate" defaultValue={toInput(doc.plannedPaymentDate)} className="w-[170px]" />
      </label>
      <Submit variant="outline">Salvar data</Submit>
      <span className="text-[12px] text-slate-500">Vazio remove. Aparece na coluna Data planejada da lista e pode ser definida em massa.</span>
    </ActionForm>
  );
}

/** Quem deve aprovar o documento aguardando aprovação, pela regra [X07]. */
export async function AprovadorExigido({ doc }: { doc: { type: string; status: string; total: number } }) {
  if (doc.status !== "SUBMITTED" || !["BILL", "PURCHASE_ORDER"].includes(doc.type)) return null;
  const a = await aprovadorDoDocumento(doc);
  return <Alert tone="info">Aprovação: {a ? `pela regra de aprovação, quem aprova é ${a.nome}.` : "qualquer administrador ou usuário financeiro."}</Alert>;
}

/** Enviar comprovante do pagamento ao fornecedor [X10]. */
export function EnviarComprovante({ paymentId }: { paymentId: string }) {
  return (
    <ActionButton action={comprovanteAcao} fields={{ id: paymentId }} size="sm" variant="ghost">
      Enviar comprovante
    </ActionButton>
  );
}

/** Aviso "Usar crédito" [X09]: fatura ou conta a pagar devida de contato com crédito disponível. */
export async function UsarCredito({ doc, write }: { doc: { id: string; type: string; status: string; amountDue: number; currency: string; contactId: string }; write: boolean }) {
  if (!["INVOICE", "BILL"].includes(doc.type) || doc.status !== "AUTHORISED" || doc.amountDue <= 0 || doc.currency !== "BRL") return null;
  const creditos = await prisma.credit.findMany({ where: { contactId: doc.contactId, side: doc.type === "INVOICE" ? "AR" : "AP", remaining: { gt: 0 } }, orderBy: { date: "asc" } });
  if (!creditos.length) return null;
  const total = creditos.reduce((s, c) => s + c.remaining, 0);
  return (
    <Card className="border-sky-200 bg-sky-50/60">
      <CardHeader title="Crédito do contato disponível" subtitle={formatBRL(total)} actions={<Link href={`/contatos/${doc.contactId}/creditos`} className="link text-[12.5px]">Ver créditos</Link>} />
      <CardBody>
        {write ? (
          <ActionForm action={usarCreditoAcao} className="grid items-end gap-3 sm:grid-cols-[1fr_160px_auto]">
            <input type="hidden" name="documentId" value={doc.id} />
            <label>
              <span className="field-label">Crédito</span>
              <Select name="creditId">
                {creditos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {ROTULO_TIPO_CREDITO[c.kind as TipoCredito] ?? c.kind} de {formatDate(c.date)} · saldo {formatBRL(c.remaining)}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">Valor</span>
              <Input name="amount" defaultValue={(Math.min(creditos[0].remaining, doc.amountDue) / 100).toFixed(2).replace(".", ",")} className="text-right" />
            </label>
            <Submit>Usar crédito</Submit>
          </ActionForm>
        ) : (
          <p className="text-[13px] text-slate-600">O contato tem crédito que pode ser usado neste documento.</p>
        )}
      </CardBody>
    </Card>
  );
}

/** Aviso no editor de fatura [V02]: "Este cliente tem N despesas faturáveis". */
export async function AvisoFaturaveis({ type, contactId }: { type: string; contactId?: string | null }) {
  if (type !== "INVOICE" || !contactId) return null;
  const f = await faturaveisDoCliente(contactId);
  if (!f.quantidade) return null;
  return (
    <Alert tone="info">
      Este cliente tem {f.quantidade} {f.quantidade === 1 ? "despesa faturável" : "despesas faturáveis"} ({formatBRL(f.total)}) a repassar.{" "}
      <Link href="/vendas/despesas-faturaveis" className="link">
        Adicionar à fatura
      </Link>
    </Alert>
  );
}
