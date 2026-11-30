import Link from "next/link";
import type { Metadata } from "next";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { listarFaturaveis } from "@/lib/servicos/faturaveis";
import { adicionarAFaturaAcao } from "@/app/acoes/compras";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "Despesas faturáveis" };

export default async function DespesasFaturaveis() {
  const user = await currentUser();
  const write = canWrite(user.role);
  const grupos = await listarFaturaveis();
  const total = grupos.reduce((s, g) => s + g.total, 0);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Vendas", href: "/vendas" }]}
        title="Despesas faturáveis"
        sub={`Contas a pagar e despesas marcadas como faturáveis, ainda não cobradas do cliente · ${formatBRL(total)}`}
      />
      <Page narrow className="space-y-4">
        {grupos.length === 0 && (
          <div className="card">
            <EmptyState title="Nada a repassar" description="Marque linhas de conta a pagar ou despesas como faturáveis a um cliente (ou a um projeto) para cobrar aqui." />
          </div>
        )}
        {grupos.map((g) => (
          <Card key={g.contactId}>
            <CardHeader
              title={
                <Link href={`/contatos/${g.contactId}`} className="hover:underline">
                  {g.nome}
                </Link>
              }
              subtitle={`${g.itens.length} item(ns) · ${formatBRL(g.total)}`}
            />
            <CardBody>
              <ActionForm action={adicionarAFaturaAcao} className="space-y-3">
                <input type="hidden" name="contactId" value={g.contactId} />
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                  <thead className="border-y bg-slate-50">
                    <tr>
                      {write && <th className="w-8" />}
                      <th className="th">Data</th>
                      <th className="th">Origem</th>
                      <th className="th">Descrição</th>
                      <th className="th">Projeto</th>
                      <th className="th text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {g.itens.map((i) => (
                      <tr key={`${i.origem}:${i.id}`}>
                        {write && (
                          <td className="td w-8">
                            <input type="checkbox" name="itens" value={`${i.origem}:${i.id}`} defaultChecked aria-label={`Incluir ${i.descricao}`} className="size-3.5 accent-brand-700" />
                          </td>
                        )}
                        <td className="td tabular-nums">{formatDate(i.data)}</td>
                        <td className="td">
                          <Badge tone={i.origem === "LINHA" ? "info" : "violet"}>{i.origem === "LINHA" ? "Conta a pagar" : "Despesa"}</Badge>{" "}
                          <Link href={i.href} className="link">
                            {i.numero}
                          </Link>
                        </td>
                        <td className="td">
                          {i.descricao}
                          {i.favorecido !== i.descricao && <span className="text-slate-500"> · {i.favorecido}</span>}
                        </td>
                        <td className="td text-slate-600">{i.projeto ?? ""}</td>
                        <td className="td num">{formatBRL(i.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                {write && (
                  <div className="flex flex-wrap items-end justify-end gap-3">
                    <label>
                      <span className="field-label">Margem (%)</span>
                      <Input name="margem" inputMode="decimal" placeholder="0" className="w-24 text-right" />
                    </label>
                    <Submit>Adicionar à fatura</Submit>
                  </div>
                )}
                {write && <p className="text-right text-[12px] text-slate-500">Completa o rascunho de repasse do cliente, se houver, ou cria um. Ao anular ou excluir a fatura, as despesas voltam para esta lista.</p>}
              </ActionForm>
            </CardBody>
          </Card>
        ))}
      </Page>
    </>
  );
}
