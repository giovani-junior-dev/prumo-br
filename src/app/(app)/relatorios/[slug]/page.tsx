import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { buildReport, REPORTS } from "@/lib/servicos/relatorios";
import { endOfMonth, startOfMonth, toInput, today, startOfYear } from "@/lib/contabil/datas";
import { ReportShell, ReportTable } from "@/components/relatorios/tabela";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { BasisFilter, PeriodsFilter } from "@/components/relatorios/filtros";
import { ReportNoteForm } from "@/components/relatorios/nota";
import { reportNoteFor } from "@/lib/servicos/relatorios/notas";
import { noteKey } from "@/lib/relatorios/tabela";
import { GenericFilters, TrackingFilter } from "@/components/relatorios/filtros-genericos";
import { regimePadrao } from "@/lib/servicos/relatorios/parametros";
import { PROJECT_REPORT_SLUGS } from "@/lib/servicos/relatorios-projetos";
import { FiltrosProjetos } from "@/components/relatorios/filtros-projetos";
import { parametrosSimples, registroDoRelatorioExiste } from "./parametros";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return { title: REPORTS.find((r) => r.slug === slug)?.title ?? "Relatório" };
}

export default async function Relatorio({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const sp = parametrosSimples(await searchParams);
  const meta = REPORTS.find((r) => r.slug === slug);
  if (!meta || slug === "fluxo-de-caixa") notFound();
  const user = await currentUser();
  const hoje = today();
  if (!(await registroDoRelatorioExiste(slug, sp))) notFound();
  const report = await buildReport(slug, sp);
  if (!report) notFound();
  const fav = !!(await prisma.reportFavorite.findUnique({ where: { userId_slug: { userId: user.id, slug } } }));
  const query = new URLSearchParams(sp).toString();
  const period = noteKey(sp);
  const note = await reportNoteFor(user.id, slug, period);

  const padrao = await regimePadrao();
  let filters: React.ReactNode;
  if (meta.filters) {
    filters = <GenericFilters kinds={meta.filters} sp={sp} />;
  } else if (slug === "dre") {
    filters = (
      <>
        <label>
          <span className="field-label">De</span>
          <Input type="date" name="inicio" defaultValue={sp.inicio ?? toInput(startOfMonth(hoje))} className="w-40" />
        </label>
        <label>
          <span className="field-label">Até</span>
          <Input type="date" name="fim" defaultValue={sp.fim ?? toInput(endOfMonth(hoje))} className="w-40" />
        </label>
        <label className="w-full sm:w-auto">
          <span className="field-label">Comparar com</span>
          <Select name="comparar" defaultValue={sp.comparar ?? ""} className="w-full sm:w-56">
            <option value="">Nenhum</option>
            <option value="anterior">Período anterior</option>
            <option value="ano">Mesmo período do ano anterior</option>
          </Select>
        </label>
        <PeriodsFilter value={sp.periodos} />
        <BasisFilter value={sp.regime} padrao={padrao} />
        <TrackingFilter sp={sp} />
        <div className="flex gap-1 text-[12.5px]">
          <a className="link" href={`?inicio=${toInput(startOfMonth(hoje))}&fim=${toInput(endOfMonth(hoje))}`}>
            Este mês
          </a>
          <span className="text-slate-300">·</span>
          <a className="link" href={`?inicio=${toInput(startOfYear(hoje))}&fim=${toInput(hoje)}`}>
            Ano até hoje
          </a>
        </div>
      </>
    );
  } else if (slug === "balanco") {
    filters = (
      <>
        <label>
          <span className="field-label">Data</span>
          <Input type="date" name="data" defaultValue={sp.data ?? toInput(hoje)} className="w-40" />
        </label>
        <label className="w-full sm:w-auto">
          <span className="field-label">Comparar com</span>
          <Select name="comparar" defaultValue={sp.comparar ?? ""} className="w-full sm:w-56">
            <option value="">Nenhum</option>
            <option value="mes">Fim do mês anterior</option>
            <option value="ano">Mesma data do ano anterior</option>
          </Select>
        </label>
        <BasisFilter value={sp.regime} padrao={padrao} />
        <TrackingFilter sp={sp} />
      </>
    );
  } else if (slug === "razao") {
    const accounts = await prisma.account.findMany({ orderBy: { code: "asc" } });
    filters = (
      <>
        <label className="w-full sm:w-auto">
          <span className="field-label">Conta</span>
          <Select name="conta" defaultValue={sp.conta ?? (report as { accountId?: string }).accountId} className="w-full sm:w-80">
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="field-label">De</span>
          <Input type="date" name="inicio" defaultValue={sp.inicio ?? toInput(startOfYear(hoje))} className="w-40" />
        </label>
        <label>
          <span className="field-label">Até</span>
          <Input type="date" name="fim" defaultValue={sp.fim ?? toInput(hoje)} className="w-40" />
        </label>
      </>
    );
  } else if (PROJECT_REPORT_SLUGS.includes(slug)) {
    filters = <FiltrosProjetos slug={slug} sp={sp} />;
  } else {
    filters = (
      <>
        <label>
          <span className="field-label">Posição em</span>
          <Input type="date" name="data" defaultValue={sp.data ?? toInput(hoje)} className="w-40" />
        </label>
        {slug === "balancete" && <BasisFilter value={sp.regime} padrao={padrao} />}
        {slug === "balancete" && <TrackingFilter sp={sp} />}
      </>
    );
  }

  return (
    <ReportShell
      slug={slug}
      title={meta.title}
      favorite={fav}
      query={query}
      saveAsTemplate={canWrite(user.role)}
      filters={
        <>
          {filters}
          <Button type="submit">Atualizar</Button>
        </>
      }
    >
      <ReportTable report={report} compact={slug === "razao"}>
        <ReportNoteForm slug={slug} period={period} text={note} canWrite={canWrite(user.role)} />
      </ReportTable>
    </ReportShell>
  );
}
