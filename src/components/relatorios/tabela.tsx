import Link from "next/link";
import { FileDown, FileSpreadsheet } from "lucide-react";
import type { Report } from "@/lib/servicos/relatorios";
import { Button } from "@/components/ui/button";
import { REPORTS } from "@/lib/servicos/relatorios";
import { PageHeader } from "@/components/ui/misc";
import { FavoriteStar } from "./estrela";
import { ActionButton } from "@/components/ui/form";
import { criarPersonalizado } from "@/app/acoes/personalizados";

export function ReportShell({
  slug,
  title,
  favorite,
  query,
  filters,
  children,
  saveAsTemplate,
}: {
  slug: string;
  title: string;
  favorite: boolean;
  query: string;
  filters: React.ReactNode;
  children: React.ReactNode;
  /** Mostra "Salvar como modelo" (relatório personalizado com os filtros atuais). */
  saveAsTemplate?: boolean;
}) {
  const related = REPORTS.filter((r) => r.slug !== slug);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Relatórios", href: "/relatorios" }]}
        title={title}
        badge={<FavoriteStar slug={slug} on={favorite} />}
        actions={
          <>
            {saveAsTemplate && (
              <ActionButton action={criarPersonalizado} fields={{ slug, params: query, nome: title }}>
                Salvar como modelo
              </ActionButton>
            )}
            <Button asChild variant="outline">
              <a href={`/api/relatorios/${slug}?formato=csv&${query}`}>
                <FileSpreadsheet /> CSV
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={`/api/relatorios/${slug}?formato=pdf&${query}`} target="_blank" rel="noreferrer">
                <FileDown /> PDF
              </a>
            </Button>
          </>
        }
      />
      <div className="mx-auto grid max-w-[1500px] lg:grid-cols-[220px_1fr]">
        <aside className="no-print hidden border-r bg-white px-4 py-5 lg:block lg:min-h-[calc(100vh-110px)]">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Relatório padrão</p>
          <p className="mt-1 font-medium text-brand-800">{title}</p>
          <p className="mt-5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Outros relatórios</p>
          <ul className="mt-1 space-y-1.5 text-[13px]">
            {related.map((r) => (
              <li key={r.slug}>
                <Link href={`/relatorios/${r.slug}`} className="text-slate-700 hover:text-brand-800 hover:underline">
                  {r.title}
                </Link>
              </li>
            ))}
          </ul>
        </aside>
        <div className="min-w-0 px-3 py-5 sm:px-6">
          <form className="no-print mb-4 flex flex-wrap items-end gap-3">{filters}</form>
          {children}
        </div>
      </div>
    </>
  );
}

export { ReportTable } from "./tabela-relatorio";
