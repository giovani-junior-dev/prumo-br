// Spec 13 [Z2]: cobrança por boleto: o que vai na próxima remessa, boletos, remessas geradas e
// retornos importados.
import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { cobrancaAtiva, previaRemessa, SITUACAO_BOLETO } from "@/lib/servicos/boletos";
import { BANCOS_BOLETO } from "@/lib/contabil/boleto";
import { gerarRemessaAcao } from "@/app/acoes/boletos";
import { PageHeader, Page, Alert, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionButton } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Cobrança por boleto" };

export default async function CobrancaPorBoleto({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const ativa = await cobrancaAtiva();
  const [previa, boletos, remessas, retornos] = await Promise.all([
    previaRemessa(),
    prisma.boleto.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.remessaCobranca.findMany({ orderBy: { geradaEm: "desc" }, take: 20, select: { id: true, numero: true, geradaEm: true, userName: true, entradas: true, baixas: true, total: true } }),
    prisma.retornoCobranca.findMany({ orderBy: { importadoEm: "desc" }, take: 20, select: { id: true, arquivo: true, importadoEm: true, userName: true, aplicadas: true, jaImportadas: true, naoEncontradas: true, erros: true } }),
  ]);
  const docs = new Map((await prisma.document.findMany({ where: { id: { in: boletos.map((b) => b.documentId) } }, include: { contact: true } })).map((d) => [d.id, d]));
  const remessaNova = param(sp, "remessa") ? remessas.find((r) => r.id === param(sp, "remessa")) : undefined;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Vendas", href: "/vendas" }]}
        title="Cobrança por boleto"
        sub={ativa ? `${BANCOS_BOLETO[ativa.dados.banco]?.nome ?? ativa.dados.banco} · ${ativa.conta.bank.account.name}` : "Boleto desligado"}
        actions={
          write ? (
            <Button asChild variant="outline">
              <Link href="/vendas/boletos/importar">Importar retorno</Link>
            </Button>
          ) : undefined
        }
      />
      <Page className="space-y-4">
        {!ativa && (
          <Alert tone="info">
            O boleto está desligado. Quem administra liga em <Link href="/configuracoes/pagamentos-online" className="link">Configurações › Pagamentos online</Link>, com a conta bancária, a carteira e o convênio de cobrança.
          </Alert>
        )}
        {remessaNova && (
          <Alert tone="success">
            Remessa {remessaNova.numero} gerada: {remessaNova.entradas} boleto(s) para registrar e {remessaNova.baixas} baixa(s).{" "}
            <a href={`/api/boletos/remessas/${remessaNova.id}`} className="link font-medium">
              Baixar o arquivo
            </a>{" "}
            e envie ao banco.
          </Alert>
        )}

        {ativa && (
          <Card>
            <CardHeader title="Próxima remessa" subtitle={`${previa.entradas.length} para registrar · ${previa.baixas.length} baixa(s)`} />
            <CardBody className="space-y-3 text-[13px]">
              {previa.faltas.map((f) => (
                <Alert key={f} tone="warning">
                  {f}
                </Alert>
              ))}
              {previa.entradas.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-y bg-slate-50">
                      <tr>
                        <th className="th">Fatura</th>
                        <th className="th">Cliente</th>
                        <th className="th">Nosso número</th>
                        <th className="th">Vencimento</th>
                        <th className="th text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {previa.entradas.map((e) => (
                        <tr key={e.numero}>
                          <td className="td">{e.numero}</td>
                          <td className="td">{e.contato}</td>
                          <td className="td tabular-nums">{e.nossoNumero}</td>
                          <td className="td tabular-nums">{formatDate(e.vencimento)}</td>
                          <td className="td text-right tabular-nums">{formatBRL(e.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {previa.baixas.length > 0 && (
                <div>
                  <p className="mb-1 font-medium text-slate-800">Pedidos de baixa</p>
                  <ul className="list-disc pl-5 text-slate-600">
                    {previa.baixas.map((b) => (
                      <li key={b.boletoId}>
                        {b.numero} · {b.contato} · {b.nossoNumero}: {b.motivo}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {previa.fora.length > 0 && (
                <div>
                  <p className="mb-1 font-medium text-slate-800">Ficam fora desta remessa</p>
                  <ul className="list-disc pl-5 text-slate-600">
                    {previa.fora.map((f) => (
                      <li key={f.documentId}>
                        <Link href={`/vendas/faturas/${f.documentId}`} className="link">
                          {f.numero}
                        </Link>{" "}
                        · {f.contato}: {f.motivo}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {!previa.faltas.length && !previa.entradas.length && !previa.baixas.length && <p className="text-slate-500">Nada para enviar ao banco agora.</p>}
              {write && !previa.faltas.length && (previa.entradas.length > 0 || previa.baixas.length > 0) && (
                <ActionButton action={gerarRemessaAcao} fields={{}} variant="default">
                  Gerar remessa
                </ActionButton>
              )}
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Boletos" subtitle="Os 100 mais recentes" />
          <CardBody className="px-0 pb-1 text-[13px]">
            {boletos.length ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="border-y bg-slate-50">
                    <tr>
                      <th className="th">Fatura</th>
                      <th className="th">Cliente</th>
                      <th className="th">Nosso número</th>
                      <th className="th">Vencimento</th>
                      <th className="th text-right">Valor</th>
                      <th className="th">Situação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {boletos.map((b) => {
                      const d = docs.get(b.documentId);
                      return (
                        <tr key={b.id}>
                          <td className="td">
                            {d ? (
                              <Link href={`/vendas/faturas/${d.id}`} className="link">
                                {d.number}
                              </Link>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="td">{d?.contact.name ?? "—"}</td>
                          <td className="td tabular-nums">{b.nossoNumeroImpresso}</td>
                          <td className="td tabular-nums">{formatDate(b.vencimento)}</td>
                          <td className="td text-right tabular-nums">{formatBRL(b.valor)}</td>
                          <td className="td">
                            {SITUACAO_BOLETO[b.status] ?? b.status}
                            {b.status === "REJEITADO" && b.motivo && <span className="block text-[12px] text-rose-700">{b.motivo}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="Nenhum boleto ainda" description="O boleto nasce no PDF ou na página pública da fatura aprovada, ou na remessa." />
            )}
          </CardBody>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader title="Remessas geradas" />
            <CardBody className="px-0 pb-1 text-[13px]">
              {remessas.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-y bg-slate-50">
                      <tr>
                        <th className="th">Nº</th>
                        <th className="th">Gerada em</th>
                        <th className="th text-right">Boletos</th>
                        <th className="th text-right">Baixas</th>
                        <th className="th" />
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {remessas.map((r) => (
                        <tr key={r.id}>
                          <td className="td tabular-nums">{r.numero}</td>
                          <td className="td tabular-nums">
                            {formatDate(r.geradaEm)} · {r.userName}
                          </td>
                          <td className="td text-right tabular-nums">{r.entradas}</td>
                          <td className="td text-right tabular-nums">{r.baixas}</td>
                          <td className="td text-right">
                            {write && (
                              <a href={`/api/boletos/remessas/${r.id}`} className="link">
                                Baixar
                              </a>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-5 py-3 text-slate-500">Nenhuma remessa gerada.</p>
              )}
            </CardBody>
          </Card>
          <Card className="min-w-0">
            <CardHeader title="Retornos importados" />
            <CardBody className="px-0 pb-1 text-[13px]">
              {retornos.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead className="border-y bg-slate-50">
                      <tr>
                        <th className="th">Arquivo</th>
                        <th className="th">Importado em</th>
                        <th className="th text-right">Aplicadas</th>
                        <th className="th text-right">Já importadas</th>
                        <th className="th text-right">Sem boleto/erro</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {retornos.map((r) => (
                        <tr key={r.id}>
                          <td className="td">
                            {write ? (
                              <Link href={`/vendas/boletos/importar?retorno=${r.id}`} className="link">
                                {r.arquivo}
                              </Link>
                            ) : (
                              r.arquivo
                            )}
                          </td>
                          <td className="td tabular-nums">
                            {formatDate(r.importadoEm)} · {r.userName}
                          </td>
                          <td className="td text-right tabular-nums">{r.aplicadas}</td>
                          <td className="td text-right tabular-nums">{r.jaImportadas}</td>
                          <td className="td text-right tabular-nums">{r.naoEncontradas + r.erros}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-5 py-3 text-slate-500">Nenhum retorno importado.</p>
              )}
            </CardBody>
          </Card>
        </div>
      </Page>
    </>
  );
}
