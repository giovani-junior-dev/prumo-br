import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { criarPersonalizado } from "@/app/acoes/personalizados";
import { CUSTOM_STATUS_LABEL, customizableReports, listCustomReports } from "@/lib/servicos/relatorios/personalizados";
import { formatDate } from "@/lib/contabil/datas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Relatórios personalizados" };

const ABAS = [
  { key: "DRAFT", label: "Rascunhos", slug: "rascunhos" },
  { key: "PUBLISHED", label: "Publicados", slug: "publicados" },
  { key: "ARCHIVED", label: "Arquivados", slug: "arquivados" },
];

export default async function Personalizados({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const aba = ABAS.find((a) => a.slug === param(sp, "aba")) ?? ABAS[1];
  const list = await listCustomReports(user.id, aba.key);
  const counts = await Promise.all(ABAS.map((a) => (a.key === "DRAFT" ? prisma.customReport.count({ where: { status: "DRAFT", createdBy: user.id } }) : prisma.customReport.count({ where: { status: a.key } }))));
  const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const bases = customizableReports();
  const title = new Map(bases.map((b) => [b.slug, b.title]));
  return (
    <>
      <PageHeader crumbs={[{ label: "Relatórios", href: "/relatorios" }]} title="Relatórios personalizados">
        <Tabs items={ABAS.map((a, i) => ({ key: a.key, label: a.label, href: `/relatorios/personalizados?aba=${a.slug}`, count: counts[i] }))} active={aba.key} />
      </PageHeader>
      <Page narrow className="space-y-5">
        {canWrite(user.role) && (
          <ActionForm action={criarPersonalizado} className="card flex flex-wrap items-end gap-3 px-4 py-3">
            <label className="w-full sm:w-auto">
              <span className="field-label">Relatório base</span>
              <Select name="slug" defaultValue="dre" className="w-full sm:w-80">
                {bases.map((b) => (
                  <option key={b.slug} value={b.slug}>
                    {b.title}
                  </option>
                ))}
              </Select>
            </label>
            <label className="w-full sm:w-auto">
              <span className="field-label">Nome</span>
              <Input name="nome" placeholder="Ex.: DRE para a diretoria" className="w-full sm:w-72" />
            </label>
            <Submit>Criar personalizado</Submit>
            <p className="w-full text-[12px] text-slate-500">Também dá para abrir qualquer relatório, ajustar os filtros e clicar em “Salvar como modelo”.</p>
          </ActionForm>
        )}
        {list.length === 0 ? (
          <EmptyState title={`Nenhum relatório em ${aba.label.toLowerCase()}`} />
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Nome</th>
                  <th className="th">Relatório base</th>
                  <th className="th">Situação</th>
                  <th className="th">Autor</th>
                  <th className="th">Alterado em</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="td">
                      <Link href={`/relatorios/personalizados/${r.id}`} className="link">
                        {r.name}
                      </Link>
                    </td>
                    <td className="td">{title.get(r.baseSlug) ?? r.baseSlug}</td>
                    <td className="td">{CUSTOM_STATUS_LABEL[r.status] ?? r.status}</td>
                    <td className="td">{users.get(r.createdBy) ?? ""}</td>
                    <td className="td">{formatDate(r.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Page>
    </>
  );
}
