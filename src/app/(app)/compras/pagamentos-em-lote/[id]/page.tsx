import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown, FileUp } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { formaDoPagamento, rotuloDaForma, seuNumeroDaRemessa } from "@/lib/contabil/cnab240";
import { STATUS_LOTE, STATUS_RETORNO, bancoAceitouLote } from "@/lib/contabil/compras";
import { dadosDaRemessa, pagamentosConfirmados } from "@/lib/servicos/compras";
import { anularLoteAcao, comprovantesDoLoteAcao, importarRetornoAcao, loteEnviadoAcao, reabrirLoteAcao } from "@/app/acoes/compras";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { ArquivoComLimite } from "@/components/arquivos/arquivo-com-limite";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";

export default async function Lote({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const write = canWrite(user.role);
  const existe = await prisma.batchPayment.findUnique({ where: { id }, select: { id: true } });
  if (!existe) notFound();
  const { lote, empresa, fornecedores, faltas } = await dadosDaRemessa(id);
  const conta = await prisma.bankAccount.findUniqueOrThrow({ where: { id: lote.bankAccountId }, include: { account: true } });
  const linha = lote.statementLineId ? await prisma.statementLine.findUnique({ where: { id: lote.statementLineId } }) : null;
  // spec 13: retornos do banco importados e a situação mais recente de cada pagamento
  const [retornos, itensRetorno] = await Promise.all([
    prisma.batchReturn.findMany({ where: { batchId: id }, orderBy: { createdAt: "desc" } }),
    prisma.batchReturnItem.findMany({ where: { batchId: id }, orderBy: { createdAt: "asc" } }),
  ]);
  const situacao = new Map(itensRetorno.map((i) => [i.seuNumero, i]));
  const rejeitados = [...situacao.values()].filter((i) => i.status === "REJECTED");
  const docsRejeitados = rejeitados.length ? await prisma.document.findMany({ where: { id: { in: rejeitados.map((i) => i.documentId) } }, include: { contact: true } }) : [];
  const st = STATUS_LOTE[lote.status] ?? { rotulo: lote.status, tom: "neutral" as const };
  const ativo = lote.status !== "VOIDED";
  const confirmados = pagamentosConfirmados(lote, itensRetorno);
  const todosPix = lote.payments.length > 0 && lote.payments.every((p) => formaDoPagamento(fornecedores[p.document.contactId]) === "PIX");
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Compras", href: "/compras" },
          { label: "Pagamentos em lote", href: "/compras/pagamentos-em-lote" },
        ]}
        title={`Lote ${lote.number}`}
        badge={<Badge tone={st.tom}>{st.rotulo}</Badge>}
        sub={
          <span>
            {formatDate(lote.date)} · {conta.account.name} · {formatBRL(lote.total)}
            {lote.reference && ` · ${lote.reference}`}
            {lote.fileName && ` · última remessa ${lote.fileName}`}
          </span>
        }
        actions={
          write &&
          ativo && (
            <>
              {faltas.length === 0 && (
                <form method="post" action={`/api/lotes/${lote.id}/remessa?formato=CNAB`}>
                  <Button type="submit" variant="outline">
                    <FileDown /> Remessa CNAB 240
                  </Button>
                </form>
              )}
              {todosPix && (
                <form method="post" action={`/api/lotes/${lote.id}/remessa?formato=PIX`}>
                  <Button type="submit" variant="outline">
                    <FileDown /> CSV de Pix
                  </Button>
                </form>
              )}
              {lote.status === "OPEN" && (
                <ActionButton action={loteEnviadoAcao} fields={{ id: lote.id }} confirm="Marcar o lote como enviado ao banco? Depois disso ele espera o retorno do banco; para anular ou gerar outra remessa, só reabrindo o lote.">
                  Marcar como enviado
                </ActionButton>
              )}
              {lote.status === "SENT" && (
                <FormDialog
                  trigger={
                    <Button variant="outline">
                      <FileUp /> Importar retorno do banco
                    </Button>
                  }
                  title="Importar retorno do banco"
                  description="Arquivo de retorno CNAB 240 de pagamentos. Confirmados ficam registrados; rejeitados são estornados e a conta volta a aguardar pagamento."
                  action={importarRetornoAcao}
                  submitLabel="Importar"
                >
                  <input type="hidden" name="id" value={lote.id} />
                  <Field label="Arquivo de retorno">
                    <ArquivoComLimite limite={LIMITES_ARQUIVO.retornoLote} name="arquivo" accept=".ret,.txt,.rem,.cnab,text/plain" required />
                  </Field>
                </FormDialog>
              )}
              {lote.status === "SENT" && !lote.statementLineId && !bancoAceitouLote(itensRetorno) && (
                <FormDialog trigger={<Button variant="outline">Banco recusou o arquivo — reabrir</Button>} title="Reabrir o lote" description="O lote volta a ficar em aberto: dá para gerar outra remessa ou anular. O motivo fica na auditoria." action={reabrirLoteAcao} submitLabel="Reabrir">
                  <input type="hidden" name="id" value={lote.id} />
                  <Field label="Motivo">
                    <Input name="motivo" required placeholder="Ex.: banco recusou o arquivo (convênio inválido)" />
                  </Field>
                </FormDialog>
              )}
              {confirmados.length > 0 && (
                <ActionButton
                  action={comprovantesDoLoteAcao}
                  fields={{ id: lote.id }}
                  confirm={`Enviar por e-mail o aviso de pagamento aos fornecedores de ${confirmados.length} pagamento(s) confirmado(s) pelo banco?`}
                >
                  Enviar comprovantes
                </ActionButton>
              )}
              {lote.status === "OPEN" && !lote.statementLineId && (
                <ActionButton action={anularLoteAcao} fields={{ id: lote.id }} variant="ghost" confirm="Anular este lote? Todos os pagamentos são estornados e as contas voltam a ficar devidas.">
                  Anular
                </ActionButton>
              )}
            </>
          )
        }
      />
      <Page narrow className="space-y-4">
        {ativo && faltas.length > 0 && (
          <Alert tone="warning">
            <p className="font-medium">A remessa não pode ser gerada ainda:</p>
            <ul className="mt-1 list-disc pl-5">
              {faltas.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <p className="mt-1">
              Complete o cadastro do fornecedor (dados bancários ou chave Pix) e, na conta bancária, o código do banco e o convênio em{" "}
              <Link href="/contabilidade/bancos" className="link">
                Bancos
              </Link>
              .
            </p>
          </Alert>
        )}
        {linha && (
          <Alert tone="success">
            Conciliado com a linha do extrato de {formatDate(linha.date)} ({linha.payee}, {formatBRL(linha.amount)}).
          </Alert>
        )}
        <div className="card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Conta a pagar</th>
                <th className="th">Fornecedor</th>
                <th className="th">Forma</th>
                <th className="th">Data</th>
                {itensRetorno.length > 0 && <th className="th">Banco</th>}
                <th className="th text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {lote.payments.map((p) => {
                const forma = rotuloDaForma(fornecedores[p.document.contactId], empresa.bancoCodigo);
                return (
                  <tr key={p.id}>
                    <td className="td">
                      <Link href={`/compras/contas/${p.documentId}`} className="link">
                        {p.document.number}
                      </Link>
                      {p.document.reference && <span className="text-slate-500"> · {p.document.reference}</span>}
                    </td>
                    <td className="td">
                      <Link href={`/contatos/${p.document.contactId}`} className="hover:underline">
                        {p.document.contact.name}
                      </Link>
                    </td>
                    <td className="td">{forma ?? <span className="text-amber-700">Sem dados bancários</span>}</td>
                    <td className="td tabular-nums">{formatDate(p.date)}</td>
                    {itensRetorno.length > 0 && (
                      <td className="td">
                        <SituacaoNoBanco item={situacao.get(seuNumeroDaRemessa(p.document.number))} />
                      </td>
                    )}
                    <td className="td num font-medium">{formatBRL(p.amount)}</td>
                  </tr>
                );
              })}
              {lote.payments.length === 0 && (
                <tr>
                  <td colSpan={itensRetorno.length > 0 ? 6 : 5} className="td text-center text-slate-500">
                    {lote.status === "VOIDED" ? "Lote anulado: os pagamentos foram estornados." : "Todos os pagamentos foram rejeitados pelo banco e estornados."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rejeitados.length > 0 && (
          <div className="card">
            <div className="border-b px-4 py-2.5 text-[13px] font-medium">Rejeitados pelo banco (estornados; a conta voltou a aguardar pagamento)</div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <tbody className="divide-y">
                  {rejeitados.map((i) => {
                    const d = docsRejeitados.find((x) => x.id === i.documentId);
                    return (
                      <tr key={i.id}>
                        <td className="td">
                          <Link href={`/compras/contas/${i.documentId}`} className="link">
                            {i.seuNumero}
                          </Link>
                          {d && <span className="text-slate-500"> · {d.contact.name}</span>}
                        </td>
                        <td className="td text-red-700">{i.reason}</td>
                        <td className="td num font-medium">{formatBRL(i.amount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {retornos.length > 0 && (
          <div className="card">
            <div className="border-b px-4 py-2.5 text-[13px] font-medium">Retornos importados</div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Arquivo</th>
                    <th className="th">Importado em</th>
                    <th className="th">Por</th>
                    <th className="th text-right">Confirmados</th>
                    <th className="th text-right">Rejeitados</th>
                    <th className="th text-right">Agendados</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {retornos.map((r) => (
                    <tr key={r.id}>
                      <td className="td">{r.fileName}</td>
                      <td className="td tabular-nums">{formatDate(r.createdAt)}</td>
                      <td className="td">{r.userName}</td>
                      <td className="td num">{r.confirmed}</td>
                      <td className="td num">{r.rejected}</td>
                      <td className="td num">{r.pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Page>
    </>
  );
}

/** Situação do pagamento no último retorno do banco (spec 13). */
function SituacaoNoBanco({ item }: { item?: { status: string; reason: string; bankReference: string } }) {
  if (!item) return <span className="text-slate-500">Sem retorno</span>;
  const st = STATUS_RETORNO[item.status] ?? { rotulo: item.status, tom: "neutral" as const };
  const dica = [item.reason, item.bankReference && `Nosso número ${item.bankReference}`].filter(Boolean).join(" · ");
  return (
    <span title={dica || undefined}>
      <Badge tone={st.tom}>{st.rotulo}</Badge>
    </span>
  );
}
