import type { Metadata } from "next";
import Link from "next/link";
import { FileDown } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addDays, formatDate, parseDate, startOfMonth, toInput, today } from "@/lib/contabil/datas";
import { clientesDoExtrato, extratoDoCliente, type TipoExtrato } from "@/lib/servicos/cobranca";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { AcoesEmMassa } from "@/components/documentos/massa";
import { enviarExtratosAcao } from "@/app/acoes/vendas";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Extratos de clientes" };

const LIMITE = 60;

export default async function Extratos({ searchParams }: { searchParams: SearchParams }) {
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? (v[0] ?? "") : (v ?? "")]));
  const user = await currentUser();
  const hoje = today();
  const filtro = sp.clientes === "todos" ? "todos" : sp.clientes === "grupo" ? "grupo" : "saldo";
  const tipo: TipoExtrato = sp.tipo === "ABERTO" ? "ABERTO" : "ATIVIDADE";
  const inicio = parseDate(sp.inicio) ?? startOfMonth(addDays(startOfMonth(hoje), -1));
  const fim = parseDate(sp.fim) ?? hoje;
  const [grupos, clientes] = await Promise.all([
    prisma.contact.findMany({ where: { isCustomer: true, group: { not: null } }, distinct: ["group"], select: { group: true }, orderBy: { group: "asc" } }),
    clientesDoExtrato(filtro, sp.grupo),
  ]);
  const extratos = await Promise.all(clientes.slice(0, LIMITE).map(async (c) => ({ c, e: await extratoDoCliente(c.id, tipo, inicio, fim) })));
  const write = canWrite(user.role);
  const query = new URLSearchParams({ tipo, inicio: toInput(inicio), fim: toInput(fim) }).toString();

  return (
    <>
      <PageHeader crumbs={[{ label: "Vendas", href: "/vendas" }]} title="Extratos de clientes" />
      <Page className="space-y-4">
        <form className="card flex flex-wrap items-end gap-3 p-3" action="/vendas/extratos">
          <label>
            <span className="field-label">Clientes</span>
            <Select name="clientes" defaultValue={filtro} className="w-[170px]">
              <option value="saldo">Com saldo em aberto</option>
              <option value="todos">Todos</option>
              <option value="grupo">De um grupo</option>
            </Select>
          </label>
          <label>
            <span className="field-label">Grupo</span>
            <Select name="grupo" defaultValue={sp.grupo ?? ""} className="w-[190px]">
              <option value="">—</option>
              {grupos.map((g) => (
                <option key={g.group} value={g.group ?? ""}>
                  {g.group}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Tipo</span>
            <Select name="tipo" defaultValue={tipo} className="w-[170px]">
              <option value="ATIVIDADE">Atividade no período</option>
              <option value="ABERTO">Só o que está em aberto</option>
            </Select>
          </label>
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="inicio" defaultValue={toInput(inicio)} className="w-[150px]" />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="fim" defaultValue={toInput(fim)} className="w-[150px]" />
          </label>
          <Button type="submit" variant="outline">
            Ver prévia
          </Button>
        </form>

        {extratos.length === 0 ? (
          <EmptyState title="Nenhum cliente para o extrato" description="Troque o filtro de clientes ou o grupo." />
        ) : (
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2 text-[12.5px] text-slate-600">
              <span>
                {clientes.length} cliente(s){clientes.length > LIMITE ? `, mostrando os ${LIMITE} primeiros` : ""} · {tipo === "ATIVIDADE" ? `de ${formatDate(inicio)} a ${formatDate(fim)}` : `posição em ${formatDate(hoje)}`}
              </span>
              {write && (
                <>
                  <input type="hidden" name="tipo" value={tipo} form="massa-extratos" />
                  <input type="hidden" name="inicio" value={toInput(inicio)} form="massa-extratos" />
                  <input type="hidden" name="fim" value={toInput(fim)} form="massa-extratos" />
                  <AcoesEmMassa formId="massa-extratos" acoes={[{ op: "enviar", rotulo: "Enviar por e-mail", confirmar: "Enviar o extrato aos clientes selecionados (modelo Extrato do cliente, com PDF)?" }]} action={enviarExtratosAcao} />
                </>
              )}
            </div>
            <ul className="divide-y">
              {extratos.map(({ c, e }) => (
                <li key={c.id} className="px-4 py-2.5 text-[13px]">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                      {write && <input type="checkbox" name="ids" value={c.id} form="massa-extratos" aria-label={`Selecionar ${c.name}`} className="size-3.5 accent-brand-700" disabled={!c.email || !c.receivesEmail} />}
                      <Link href={`/contatos/${c.id}`} className="link min-w-[220px] font-medium">
                        {c.name}
                      </Link>
                      <span className="min-w-[200px] text-slate-500">{c.email && c.receivesEmail ? c.email : "sem e-mail para envio"}</span>
                      {tipo === "ATIVIDADE" && <span className="text-slate-500">Saldo anterior {formatBRL(e.saldoInicial)}</span>}
                      <span className="text-slate-500">{e.linhas.length} movimento(s)</span>
                      <span className="ml-auto font-semibold tabular-nums">{formatBRL(e.saldoFinal)}</span>
                      <a href={`/api/extratos/${c.id}/pdf?${query}`} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">
                        <FileDown className="size-3.5" /> PDF
                      </a>
                    </summary>
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-[12.5px]">
                        <tbody className="divide-y divide-slate-100">
                          {e.linhas.map((l, i) => (
                            <tr key={i}>
                              <td className="td w-[100px] tabular-nums">{formatDate(l.data)}</td>
                              <td className="td w-[110px]">{l.numero}</td>
                              <td className="td">{l.descricao}</td>
                              <td className="td num">{formatBRL(l.valor)}</td>
                              <td className="td num font-medium">{formatBRL(l.saldo)}</td>
                            </tr>
                          ))}
                          {!e.linhas.length && (
                            <tr>
                              <td className="td text-slate-500" colSpan={5}>
                                Nenhum movimento.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Page>
    </>
  );
}
