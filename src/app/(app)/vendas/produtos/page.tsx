import Link from "next/link";
import type { Metadata } from "next";
import { Plus, Search, X } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { consultarProdutos } from "@/lib/servicos/produtos";
import { lerColunas, limparQuery, visoesDe } from "@/lib/servicos/listas";
import { hrefLista } from "@/lib/listas";
import { PageHeader, Page } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { MenuButton } from "@/components/ui/menus";
import { Paginacao } from "@/components/listas/paginacao";
import { chaveDaLista } from "@/components/listas/chave-da-lista";
import { Colunas } from "@/components/listas/colunas";
import { Visoes } from "@/components/listas/visoes";
import type { SearchParams } from "@/lib/utils";
import { TabelaProdutos } from "./tabela";
import { COLUNAS_PADRAO, COLUNAS_PRODUTOS } from "./colunas";

export const metadata: Metadata = { title: "Produtos e serviços" };

const LISTA = "produtos";
const BASE = "/vendas/produtos";

export default async function Produtos({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const user = await currentUser();
  const write = canWrite(user.role);
  const [{ status, q, categoria, lista, itens, total }, categorias, visiveis, visoes] = await Promise.all([
    consultarProdutos(sp),
    prisma.itemCategory.findMany({ orderBy: { name: "asc" } }),
    lerColunas(user.id, LISTA, COLUNAS_PADRAO),
    visoesDe(user.id, LISTA),
  ]);
  const queryAtual = limparQuery(new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1])).toString());
  const filtrado = status !== "ativos" || !!categoria || !!q;
  const nomeCategoria = categoria === "sem" ? "Sem categoria" : categorias.find((c) => c.id === categoria)?.name;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Vendas", href: "/vendas" }]}
        title="Produtos e serviços"
        actions={
          <>
            <Button asChild variant="outline">
              <a href="/api/exportar/produtos">Exportar CSV</a>
            </Button>
            {write && (
              <MenuButton
                label="Estoque e cadastro"
                items={[
                  { label: "Ajustes de estoque", href: `${BASE}/ajustes` },
                  { label: "Novo ajuste de estoque", href: `${BASE}/ajustes/novo` },
                  { label: "Categorias", href: `${BASE}/categorias` },
                  { label: "Importar produtos", href: `${BASE}/importar` },
                ]}
              />
            )}
            {!write && (
              <Button asChild variant="outline">
                <Link href={`${BASE}/ajustes`}>Ajustes de estoque</Link>
              </Button>
            )}
            {write && (
              <Button asChild>
                <Link href={`${BASE}/novo`}>
                  <Plus /> Novo item
                </Link>
              </Button>
            )}
          </>
        }
      />
      <Page>
        <div className="card">
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <span className="text-[12.5px] text-slate-500">Filtro:</span>
            {["ativos", "inativos", "todos"].map((s) => (
              <Link key={s} href={hrefLista(BASE, sp, { status: s === "ativos" ? undefined : s, pagina: undefined })} className={`rounded-md border px-2 py-0.5 text-[12.5px] ${s === status ? "border-brand-600 bg-brand-50 font-medium text-brand-800" : "text-slate-600 hover:bg-slate-50"}`}>
                Status: {{ ativos: "Ativos", inativos: "Inativos", todos: "Todos" }[s]}
              </Link>
            ))}
            {nomeCategoria && <span className="rounded-md border border-brand-600 bg-brand-50 px-2 py-0.5 text-[12.5px] font-medium text-brand-800">Categoria: {nomeCategoria}</span>}
            {filtrado && (
              <Link href={BASE} className="flex items-center gap-1 text-[12.5px] text-slate-500 hover:text-slate-800">
                <X className="size-3.5" /> Limpar filtros
              </Link>
            )}
            <form className="ml-auto flex flex-wrap items-center gap-2" action={BASE}>
              {status !== "ativos" && <input type="hidden" name="status" value={status} />}
              {sp.ordem && <input type="hidden" name="ordem" value={sp.ordem} />}
              {sp.dir && <input type="hidden" name="dir" value={sp.dir} />}
              <Select name="categoria" defaultValue={categoria} aria-label="Categoria" className="h-8 w-44">
                <option value="">Todas as categorias</option>
                <option value="sem">Sem categoria</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-slate-400" />
                <Input name="q" defaultValue={q} placeholder="Buscar código ou nome" className="pl-8" />
              </div>
              <Button size="sm" variant="outline" type="submit">
                Filtrar
              </Button>
            </form>
            <span className="flex items-center gap-1">
              <Colunas lista={LISTA} opcoes={COLUNAS_PRODUTOS} visiveis={visiveis} />
              <Visoes lista={LISTA} base={BASE} query={queryAtual} visoes={visoes.map((v) => ({ id: v.id, name: v.name, query: v.query, shared: v.shared, minha: v.userId === user.id }))} podeCompartilhar={write} />
            </span>
          </div>
          <TabelaProdutos
            key={chaveDaLista(sp)}
            base={BASE}
            sp={sp}
            lista={lista}
            write={write}
            colunas={visiveis}
            categorias={categorias.map((c) => ({ id: c.id, name: c.name }))}
            itens={itens.map((i) => ({
              id: i.id,
              code: i.code,
              name: i.name,
              categoria: i.category?.name ?? "",
              costPrice: i.costPrice,
              salePrice: i.salePrice,
              tracked: i.tracked,
              quantityOnHand: i.quantityOnHand,
              active: i.active,
            }))}
            vazio={`Nenhum item ${{ ativos: "ativo", inativos: "inativo", todos: "" }[status] ?? ""}${nomeCategoria ? ` em ${nomeCategoria}` : ""}`.trim()}
          />
          <Paginacao base={BASE} sp={sp} lista={lista} total={total} />
        </div>
      </Page>
    </>
  );
}
