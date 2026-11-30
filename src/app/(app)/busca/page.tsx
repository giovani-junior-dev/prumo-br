import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { formatDate, today } from "@/lib/contabil/datas";
import { displayStatus, type DocType } from "@/lib/contabil/status";
import { DOC_META } from "@/lib/servicos/documentos";
import { PageHeader, Page, Avatar, EmptyState } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { SearchParams } from "@/lib/utils";
import { busca } from "@/lib/limites";
import { digitosDeDocumento, indiceCego } from "@/lib/cofre";

export const metadata: Metadata = { title: "Busca" };

export default async function Busca({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const q = busca(sp.q);
  const cents = parseBRL(q);
  // CPF/CNPJ completo (11 ou 14 dígitos) acha pelo índice cego; busca parcial de documento não existe.
  const ondeContatos = q
    ? (() => {
        const digitos = digitosDeDocumento(q);
        if (digitos) return { documentHash: indiceCego(digitos) };
        return { OR: [{ name: { contains: q } }, { email: { contains: q } }] };
      })()
    : {};
  const [contacts, docs, items, projects] = q
    ? await Promise.all([
        prisma.contact.findMany({ where: ondeContatos, take: 10 }),
        prisma.document.findMany({
          where: { OR: [{ number: { contains: q } }, { reference: { contains: q } }, { contact: { name: { contains: q } } }, ...(cents && cents > 0 ? [{ total: cents }] : [])] },
          include: { contact: true },
          orderBy: { issueDate: "desc" },
          take: 25,
        }),
        prisma.item.findMany({ where: { OR: [{ code: { contains: q } }, { name: { contains: q } }] }, take: 10 }),
        prisma.project.findMany({ where: { name: { contains: q } }, include: { contact: true }, take: 10 }),
      ])
    : [[], [], [], []];
  const hoje = today();
  const total = contacts.length + docs.length + items.length + projects.length;
  return (
    <>
      <PageHeader title="Busca">
        <form className="flex max-w-xl gap-2 pb-3" action="/busca">
          <Input name="q" defaultValue={q} placeholder="Contato, número do documento, referência, valor, produto ou projeto" autoFocus />
          <Button type="submit">Buscar</Button>
        </form>
      </PageHeader>
      <Page narrow className="space-y-4">
        {!q && <EmptyState title="Digite algo para buscar" description="A busca procura em contatos, faturas, orçamentos, contas a pagar, pedidos, produtos e projetos." />}
        {q && total === 0 && <EmptyState title={`Nada encontrado para “${q}”`} />}
        {contacts.length > 0 && (
          <section className="card">
            <h2 className="border-b px-4 py-2.5 font-semibold text-slate-800">Contatos</h2>
            <ul className="divide-y">
              {contacts.map((c) => (
                <li key={c.id}>
                  <Link href={`/contatos/${c.id}`} className="flex items-center gap-2 px-4 py-2 hover:bg-slate-50">
                    <Avatar name={c.name} /> <span className="font-medium">{c.name}</span> <span className="text-[12px] text-slate-500">{c.email}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {docs.length > 0 && (
          <section className="card">
            <h2 className="border-b px-4 py-2.5 font-semibold text-slate-800">Documentos</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <tbody className="divide-y">
                  {docs.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="td">
                        <Link href={`${DOC_META[d.type as DocType].base}/${d.id}`} className="link font-medium">
                          {d.number}
                        </Link>
                        <span className="ml-2 text-[12px] text-slate-500">{DOC_META[d.type as DocType].label}</span>
                      </td>
                      <td className="td">{d.contact.name}</td>
                      <td className="td text-slate-600">{d.reference}</td>
                      <td className="td tabular-nums">{formatDate(d.issueDate)}</td>
                      <td className="td num">{formatBRL(d.total)}</td>
                      <td className="td">
                        <StatusBadge kind={d.type} status={displayStatus(d, hoje)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        {(items.length > 0 || projects.length > 0) && (
          <div className="grid gap-4 md:grid-cols-2">
            {items.length > 0 && (
              <section className="card">
                <h2 className="border-b px-4 py-2.5 font-semibold text-slate-800">Produtos e serviços</h2>
                <ul className="divide-y">
                  {items.map((i) => (
                    <li key={i.id}>
                      <Link href={`/vendas/produtos/${i.id}`} className="flex justify-between px-4 py-2 hover:bg-slate-50">
                        <span>
                          <span className="text-slate-500">{i.code}</span> {i.name}
                        </span>
                        <span className="tabular-nums">{i.salePrice !== null ? formatBRL(i.salePrice) : ""}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {projects.length > 0 && (
              <section className="card">
                <h2 className="border-b px-4 py-2.5 font-semibold text-slate-800">Projetos</h2>
                <ul className="divide-y">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <Link href={`/projetos/${p.id}`} className="block px-4 py-2 hover:bg-slate-50">
                        <b>{p.contact.name}</b> {p.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </Page>
    </>
  );
}
