import Link from "next/link";
import type { Metadata } from "next";
import { Download, FolderTree, Plus, Search, Upload } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Visoes } from "@/components/listas/visoes";
import { Colunas } from "@/components/listas/colunas";
import { Paginacao } from "@/components/listas/paginacao";
import { chaveDaLista } from "@/components/listas/chave-da-lista";
import { ABAS_CONTATOS, COLUNAS_CONTATOS, COLUNAS_PADRAO, LISTA_CONTATOS, TIPOS_CONTATO, filtrosAtivos } from "@/lib/contatos/filtro";
import { consultarContatos } from "@/lib/servicos/contatos";
import { lerColunas, limparQuery, visoesDe } from "@/lib/servicos/listas";
import { cn, type SearchParams } from "@/lib/utils";
import { ContactTable } from "./tabela";
import { LIMITES } from "@/lib/limites";

export const metadata: Metadata = { title: "Contatos" };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Contatos({ searchParams }: { searchParams: SearchParams }) {
  const bruto = await searchParams;
  const sp = Object.fromEntries(Object.entries(bruto).map(([k, v]) => [k, um(v)])) as Record<string, string | undefined>;
  const user = await currentUser();
  const write = canWrite(user.role);
  const [visiveis, visoes] = await Promise.all([lerColunas(user.id, LISTA_CONTATOS, COLUNAS_PADRAO), visoesDe(user.id, LISTA_CONTATOS)]);
  const [{ filtros, lista, linhas, total }, grupos, counts] = await Promise.all([
    consultarContatos(sp, { movimento: visiveis.includes("movimento") || sp.ordem === "movimento" }),
    prisma.contactGroup.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    Promise.all(ABAS_CONTATOS.map((a) => prisma.contact.count({ where: a.where }))),
  ]);
  const aba = filtros.aba;
  const queryAtual = limparQuery(new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1])).toString());
  const nFiltros = filtrosAtivos(filtros);
  const grupoAtual = grupos.find((g) => g.id === filtros.grupo);
  const exportar = `/api/exportar/contatos${queryAtual ? `?${queryAtual}` : ""}`;
  const minhas = visoes.map((v) => ({ id: v.id, name: v.name, query: v.query, shared: v.shared, minha: v.userId === user.id }));

  return (
    <>
      <PageHeader
        title="Contatos"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/contatos/grupos">
                <FolderTree /> Grupos
              </Link>
            </Button>
            {write && (
              <Button asChild variant="outline">
                <Link href="/contatos/importar">
                  <Upload /> Importar
                </Link>
              </Button>
            )}
            {write && (
              <Button asChild>
                <Link href="/contatos/novo">
                  <Plus /> Novo contato
                </Link>
              </Button>
            )}
          </>
        }
      >
        <Tabs active={aba.key} items={ABAS_CONTATOS.map((t, i) => ({ key: t.key, label: t.label, href: `/contatos?aba=${t.key}`, count: counts[i] }))} />
      </PageHeader>
      <Page className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <aside className="card h-fit text-[13px]" aria-label="Listas inteligentes">
          <p className="border-b px-3 py-2 text-[11.5px] font-semibold uppercase text-slate-500">Listas inteligentes</p>
          {minhas.length === 0 ? (
            <p className="px-3 py-2 text-[12.5px] text-slate-500">Filtre a lista e use &quot;Visões → Salvar a visão atual&quot; para criar uma lista inteligente.</p>
          ) : (
            <ul className="py-1">
              {minhas.map((v) => (
                <li key={v.id}>
                  <Link href={v.query ? `/contatos?${v.query}` : "/contatos"} className={cn("block truncate px-3 py-1.5 hover:bg-slate-50", v.query === queryAtual ? "bg-brand-50/70 font-semibold text-brand-800" : "text-slate-700")}>
                    {v.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="border-y px-3 py-2 text-[11.5px] font-semibold uppercase text-slate-500">Grupos</p>
          <ul className="max-h-64 overflow-y-auto py-1">
            {grupos.map((g) => (
              <li key={g.id}>
                <Link href={`/contatos?grupo=${g.id}`} className={cn("block truncate px-3 py-1.5 hover:bg-slate-50", g.id === filtros.grupo ? "bg-brand-50/70 font-semibold text-brand-800" : "text-slate-700")}>
                  {g.name}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/contatos/grupos" className="link block px-3 py-1.5 text-[12.5px]">
                Gerenciar grupos
              </Link>
            </li>
          </ul>
        </aside>
        <div className="card min-w-0">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 className="font-semibold text-slate-800">
              {aba.label === "Todos" ? "Todos os contatos" : aba.label}
              {grupoAtual && <span className="font-normal text-slate-500"> · grupo {grupoAtual.name}</span>}
              {filtros.grupo === "sem" && <span className="font-normal text-slate-500"> · sem grupo</span>}
            </h2>
          </div>
          <form className="space-y-2 border-b p-3" action="/contatos">
            <input type="hidden" name="aba" value={aba.key} />
            {sp.ordem && <input type="hidden" name="ordem" value={sp.ordem} />}
            {sp.dir && <input type="hidden" name="dir" value={sp.dir} />}
            {sp.tamanho && <input type="hidden" name="tamanho" value={sp.tamanho} />}
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative min-w-[240px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-slate-400" />
                <Input name="q" defaultValue={filtros.q} placeholder="Buscar contato por nome, e-mail ou CPF/CNPJ" className="pl-8" />
              </label>
              <Select name="grupo" defaultValue={filtros.grupo} className="w-48" aria-label="Grupo">
                <option value="">Todos os grupos</option>
                <option value="sem">Sem grupo</option>
                {grupos.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
              <Button type="submit" variant="outline">
                Filtrar
              </Button>
              {(filtros.q || nFiltros > 0) && (
                <Link href={`/contatos?aba=${aba.key}`} className="link text-[12.5px]">
                  Limpar
                </Link>
              )}
            </div>
            <details open={nFiltros > (filtros.grupo ? 1 : 0)}>
              <summary className="cursor-pointer text-[12.5px] font-medium text-slate-600">Mais filtros{nFiltros ? ` (${nFiltros} ligado${nFiltros > 1 ? "s" : ""})` : ""}</summary>
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <label>
                  <span className="field-label">Tipo</span>
                  <Select name="tipo" defaultValue={filtros.tipo} className="w-48">
                    <option value="">Qualquer</option>
                    {Object.entries(TIPOS_CONTATO).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  <span className="field-label">A receber maior que (R$)</span>
                  <Input name="receber" defaultValue={sp.receber ?? ""} inputMode="decimal" className="w-36" />
                </label>
                <label>
                  <span className="field-label">A pagar maior que (R$)</span>
                  <Input name="pagar" defaultValue={sp.pagar ?? ""} inputMode="decimal" className="w-36" />
                </label>
                <label>
                  <span className="field-label">Sem movimento há (dias)</span>
                  <Input name="parado" type="number" min={1} defaultValue={filtros.paradoDias ?? ""} className="w-32" />
                </label>
                <label>
                  <span className="field-label">Cidade</span>
                  <Input name="cidade" defaultValue={filtros.cidade} className="w-40" />
                </label>
                <label>
                  <span className="field-label">UF</span>
                  <Input name="uf" defaultValue={filtros.uf} maxLength={LIMITES.uf} className="w-16 uppercase" />
                </label>
                <label className="flex items-center gap-2 pb-2 text-[13px]">
                  <input type="checkbox" name="vencidos" value="1" defaultChecked={filtros.vencidos} className="size-4 accent-brand-700" /> Com vencidos
                </label>
              </div>
            </details>
          </form>
          <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-2 text-[12px] text-slate-500">
            <span>
              {total} {total === 1 ? "contato" : "contatos"}
            </span>
            <a href={exportar} className="link inline-flex items-center gap-1">
              <Download className="size-3.5" /> Exportar CSV
            </a>
            <Visoes lista={LISTA_CONTATOS} base="/contatos" query={queryAtual} visoes={minhas} podeCompartilhar={write} />
            <Colunas lista={LISTA_CONTATOS} opcoes={COLUNAS_CONTATOS.map((c) => ({ chave: c.chave, rotulo: c.rotulo }))} visiveis={visiveis} />
          </div>
          <ContactTable
            key={chaveDaLista(sp)}
            rows={linhas}
            colunas={COLUNAS_CONTATOS.filter((c) => visiveis.includes(c.chave)).map((c) => c.chave)}
            grupos={grupos}
            write={write}
            archived={aba.key === "arquivados"}
            sp={sp}
            lista={lista}
          />
          <Paginacao base="/contatos" sp={sp} lista={lista} total={total} />
        </div>
      </Page>
    </>
  );
}
