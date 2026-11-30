import Link from "next/link";
import type { Metadata } from "next";
import { Download } from "lucide-react";
import { prisma } from "@/lib/db";
import { addDays, formatDate, parseDate, toInput, today } from "@/lib/contabil/datas";
import { contextoLinks, historico, linkRegistro, ROTULO_ACAO, ROTULO_REGISTRO } from "@/lib/servicos/auditoria-painel";
import { lerLista } from "@/lib/listas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Paginacao } from "@/components/listas/paginacao";
import { param, type SearchParams } from "@/lib/utils";
import { currentUser } from "@/lib/permissoes";

export const metadata: Metadata = { title: "Histórico e notas" };

const hora = (d: Date) => d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const valor = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

export default async function Historico({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const spTexto = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const ate = parseDate(param(sp, "ate")) ?? today();
  const de = parseDate(param(sp, "de")) ?? addDays(ate, -29);
  const filtro = { de, ate, usuario: param(sp, "usuario"), tipo: param(sp, "tipo"), acao: param(sp, "acao") };
  const admin = (await currentUser()).role === "ADMIN";
  const [linhas, usuarios, entidades] = await Promise.all([
    historico(filtro, 1000, { admin }),
    prisma.auditLog.findMany({ distinct: ["userName"], select: { userName: true }, orderBy: { userName: "asc" } }),
    prisma.auditLog.findMany({ distinct: ["entity"], select: { entity: true }, orderBy: { entity: "asc" } }),
  ]);
  const lista = lerLista(sp, { ordens: ["data"], padrao: "data" });
  const pagina = linhas.slice(lista.skip, lista.skip + lista.take);
  const links = await contextoLinks(pagina);
  const base = "/contabilidade/historico";
  const csv = `/api/exportar/historico?${new URLSearchParams({ de: toInput(de), ate: toInput(ate), ...(filtro.usuario ? { usuario: filtro.usuario } : {}), ...(filtro.tipo ? { tipo: filtro.tipo } : {}), ...(filtro.acao ? { acao: filtro.acao } : {}) })}`;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Painel de auditoria", href: "/contabilidade/auditoria" }]}
        title="Histórico e notas"
        actions={
          <Button asChild variant="outline">
            <a href={csv}>
              <Download /> Exportar CSV
            </a>
          </Button>
        }
      />
      <Page className="space-y-3">
        <form className="card flex flex-wrap items-end gap-2 p-3 text-[13px]" action={base}>
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="de" defaultValue={toInput(de)} />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="ate" defaultValue={toInput(ate)} />
          </label>
          <label>
            <span className="field-label">Usuário</span>
            <Select name="usuario" defaultValue={filtro.usuario}>
              <option value="">Todos</option>
              {usuarios.map((u) => (
                <option key={u.userName} value={u.userName}>
                  {u.userName}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Tipo de registro</span>
            <Select name="tipo" defaultValue={filtro.tipo}>
              <option value="">Todos</option>
              {[...new Set(["Document", ...entidades.map((e) => e.entity)])].map((e) => (
                <option key={e} value={e}>
                  {ROTULO_REGISTRO[e] ?? e}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Ação</span>
            <Select name="acao" defaultValue={filtro.acao}>
              <option value="">Todas</option>
              {Object.entries(ROTULO_ACAO).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit" variant="outline">
            Filtrar
          </Button>
        </form>

        <div className="card">
          {pagina.length === 0 ? (
            <EmptyState title="Nada no período" description="Mude o período ou os filtros." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Quando</th>
                  <th className="th">Usuário</th>
                  <th className="th">Registro</th>
                  <th className="th">Ação</th>
                  <th className="th">Resumo e alterações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagina.map((l) => {
                  const href = linkRegistro(l.entity, l.entityId, links);
                  const campos = Object.entries(l.diferenca);
                  return (
                    <tr key={`${l.origem}-${l.id}`} className="align-top">
                      <td className="td whitespace-nowrap tabular-nums">
                        {formatDate(l.at)} {hora(l.at)}
                      </td>
                      <td className="td">{l.userName}</td>
                      <td className="td">
                        {href ? (
                          <Link href={href} className="link">
                            {ROTULO_REGISTRO[l.entity] ?? l.entity}
                          </Link>
                        ) : (
                          (ROTULO_REGISTRO[l.entity] ?? l.entity)
                        )}
                      </td>
                      <td className="td">{l.origem === "HISTORY" ? l.acao : (ROTULO_ACAO[l.acao] ?? l.acao)}</td>
                      <td className="td">
                        <span className="text-slate-700">{l.resumo}</span>
                        {campos.length > 0 && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-[12px] text-brand-800">Antes e depois ({campos.length})</summary>
                            <div className="mt-1 overflow-x-auto">
                              <table className="w-full text-[12px]">
                              <thead>
                                <tr className="text-slate-500">
                                  <th className="pr-2 text-left font-medium">Campo</th>
                                  <th className="pr-2 text-left font-medium">Antes</th>
                                  <th className="text-left font-medium">Depois</th>
                                </tr>
                              </thead>
                              <tbody>
                                {campos.map(([k, d]) => (
                                  <tr key={k}>
                                    <td className="pr-2 text-slate-600">{k}</td>
                                    <td className="max-w-[260px] break-all pr-2 text-rose-800">{valor(d.antes)}</td>
                                    <td className="max-w-[260px] break-all text-emerald-800">{valor(d.depois)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            </div>
                          </details>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
          <Paginacao base={base} sp={spTexto} lista={lista} total={linhas.length} />
        </div>
      </Page>
    </>
  );
}
