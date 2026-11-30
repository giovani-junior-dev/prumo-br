import Link from "next/link";
import type { Metadata } from "next";
import { Search } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/permissoes";
import { REPORTS } from "@/lib/servicos/relatorios";
import { PageHeader } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { FavoriteStar } from "@/components/relatorios/estrela";
import { CollapsibleSection } from "@/components/relatorios/secao";
import { param, type SearchParams } from "@/lib/utils";
import { busca } from "@/lib/limites";

export const metadata: Metadata = { title: "Relatórios" };

export default async function Relatorios({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const q = busca(sp.q).toLowerCase();
  const desc = param(sp, "desc") === "1";
  const user = await currentUser();
  const favs = new Set((await prisma.reportFavorite.findMany({ where: { userId: user.id } })).map((f) => f.slug));
  const list = REPORTS.filter((r) => !q || r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q));
  const categories = [...new Set(list.map((r) => r.category))];
  const favorites = list.filter((r) => favs.has(r.slug));

  const Item = ({ r }: { r: (typeof REPORTS)[number] }) => (
    <li className="flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50">
      <FavoriteStar slug={r.slug} on={favs.has(r.slug)} />
      <div className="pt-0.5">
        <Link href={`/relatorios/${r.slug}`} className="text-[13.5px] text-slate-800 hover:text-brand-800 hover:underline">
          {r.title}
        </Link>
        {desc && <p className="text-[12px] text-slate-500">{r.description}</p>}
      </div>
    </li>
  );
  const Grid = ({ items }: { items: typeof REPORTS }) => {
    const half = Math.ceil(items.length / 2);
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {[items.slice(0, half), items.slice(half)].map((col, i) =>
          col.length ? (
            <ul key={i} className="card h-fit divide-y">
              {col.map((r) => (
                <Item key={r.slug} r={r} />
              ))}
            </ul>
          ) : null,
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader
        title="Relatórios"
        actions={
          <form className="relative w-full sm:w-72" action="/relatorios">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-slate-400" />
            <Input name="q" defaultValue={q} placeholder="Encontrar um relatório" className="pl-8" />
          </form>
        }
      />
      <div className="border-b bg-slate-100/60">
        <div className="mx-auto max-w-[1000px] px-6 py-5">
          <CollapsibleSection id="Favoritos" title="Favoritos">
            {favorites.length ? <Grid items={favorites} /> : <p className="text-[13px] text-slate-500">Marque relatórios com a estrela para vê-los aqui.</p>}
          </CollapsibleSection>
        </div>
      </div>
      <div className="mx-auto max-w-[1000px] px-6 py-5">
        <div className="mb-4 flex items-center justify-between border-b pb-3">
          <h2 className="font-semibold text-slate-800">Todos os relatórios</h2>
          <Link href={`/relatorios?desc=${desc ? "0" : "1"}${q ? `&q=${q}` : ""}`} className="flex items-center gap-2 text-[13px] text-slate-600">
            Mostrar descrições
            <span className={`relative inline-block h-4 w-7 rounded-full ${desc ? "bg-brand-600" : "bg-slate-300"}`}>
              <span className={`absolute top-0.5 size-3 rounded-full bg-white transition-all ${desc ? "left-3.5" : "left-0.5"}`} />
            </span>
          </Link>
        </div>
        {categories.map((c) => (
          <CollapsibleSection key={c} id={c} title={c} className="mb-6">
            <Grid items={list.filter((r) => r.category === c)} />
          </CollapsibleSection>
        ))}
        {list.length === 0 && <p className="text-slate-500">Nenhum relatório encontrado.</p>}
      </div>
    </>
  );
}
