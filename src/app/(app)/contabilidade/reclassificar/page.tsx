import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { buscarLinhasParaReclassificar, ORIGENS, type OrigemLinha } from "@/lib/servicos/reclassificar";
import { categoriasParaForm } from "@/lib/servicos/rastreio";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, parseDate, toInput } from "@/lib/contabil/datas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { reclassificarLinhas } from "@/app/acoes/lancamentos";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Localizar e reclassificar" };

const LIMITE = 500;

export default async function Reclassificar({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const origem = (Object.keys(ORIGENS).includes(param(sp, "origem")) ? param(sp, "origem") : "") as OrigemLinha | "";
  const filtro = {
    accountId: param(sp, "conta"),
    taxRateId: param(sp, "aliquota"),
    contactId: param(sp, "contato"),
    tracking1Id: param(sp, "rastreio1"),
    tracking2Id: param(sp, "rastreio2"),
    de: parseDate(param(sp, "de")),
    ate: parseDate(param(sp, "ate")),
    origem,
  };
  const buscou = Object.values(filtro).some(Boolean);
  const [accounts, rates, contacts, tracking, linhas] = await Promise.all([
    prisma.account.findMany({ where: { archived: false }, orderBy: { code: "asc" } }),
    prisma.taxRate.findMany({ where: { archived: false } }),
    prisma.contact.findMany({ where: { archived: false }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    categoriasParaForm(),
    buscou ? buscarLinhasParaReclassificar(filtro, LIMITE) : Promise.resolve([]),
  ]);
  const destino = accounts.filter((a) => !a.systemKey && a.type !== "BANK");
  const nomeAliquota = new Map(rates.map((r) => [r.id, r.name]));
  const nomeOpcao = new Map(tracking.flatMap((c) => c.options.map((o) => [o.id, o.name] as const)));
  const origemDe = (t: string) => Object.values(ORIGENS).find((o) => o.tipos.includes(t))?.rotulo ?? t;
  const cat = (pos: number) => tracking.find((c) => c.position === pos);
  return (
    <>
      <PageHeader crumbs={[{ label: "Contabilidade", href: "/contabilidade/lancamentos" }]} title="Localizar e reclassificar" />
      <Page className="space-y-3">
        <form className="card grid gap-2 p-3 text-[13px] sm:grid-cols-4" action="/contabilidade/reclassificar">
          <label>
            <span className="field-label">Conta</span>
            <Select name="conta" defaultValue={filtro.accountId}>
              <option value="">Todas</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Alíquota</span>
            <Select name="aliquota" defaultValue={filtro.taxRateId}>
              <option value="">Todas</option>
              {rates.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Contato</span>
            <Select name="contato" defaultValue={filtro.contactId}>
              <option value="">Todos</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Origem</span>
            <Select name="origem" defaultValue={origem}>
              <option value="">Todas</option>
              {Object.entries(ORIGENS).map(([k, o]) => (
                <option key={k} value={k}>
                  {o.rotulo}
                </option>
              ))}
            </Select>
          </label>
          {tracking.map((c) => (
            <label key={c.id}>
              <span className="field-label">{c.name}</span>
              <Select name={`rastreio${c.position}`} defaultValue={c.position === 1 ? filtro.tracking1Id : filtro.tracking2Id}>
                <option value="">Todas</option>
                {c.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </label>
          ))}
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="de" defaultValue={toInput(filtro.de)} />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="ate" defaultValue={toInput(filtro.ate)} />
          </label>
          <div className="flex items-end gap-2">
            <Button type="submit" variant="outline">
              Localizar
            </Button>
            {buscou && (
              <Button asChild variant="ghost">
                <Link href="/contabilidade/reclassificar">Limpar</Link>
              </Button>
            )}
          </div>
        </form>

        {/* Fica na tela mesmo quando a busca esvazia depois de reclassificar, para o aviso do resultado aparecer. */}
        {write && buscou && (
          <ActionForm id="reclassificar" action={reclassificarLinhas} className="card grid gap-2 p-3 text-[13px] sm:grid-cols-2 lg:grid-cols-5">
            <label>
              <span className="field-label">Nova conta</span>
              <Select name="accountId" defaultValue="">
                <option value="">Não mudar</option>
                {destino.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">Nova alíquota</span>
              <Select name="taxRateId" defaultValue="">
                <option value="">Não mudar</option>
                <option value="-">Sem alíquota</option>
                {rates.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            </label>
            {[1, 2].map((pos) => {
              const c = cat(pos);
              return c ? (
                <label key={pos}>
                  <span className="field-label">Novo {c.name.toLowerCase()}</span>
                  <Select name={`tracking${pos}Id`} defaultValue="">
                    <option value="">Não mudar</option>
                    <option value="-">Sem {c.name.toLowerCase()}</option>
                    {c.options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : null;
            })}
            <div className="flex items-end">
              <Submit>Reclassificar selecionadas</Submit>
            </div>
            <p className="text-[12px] text-slate-500 sm:col-span-2 lg:col-span-5">
              Cada lançamento é refeito (o antigo fica anulado) e o histórico guarda a classificação anterior. Linhas em data bloqueada ficam como estão e aparecem no aviso.
            </p>
          </ActionForm>
        )}

        <div className="card">
          {!buscou ? (
            <EmptyState title="Escolha um filtro e clique em Localizar" description="Por exemplo, todas as linhas de uma conta num período, para trocar a conta, a alíquota ou o rastreio de uma vez." />
          ) : linhas.length === 0 ? (
            <EmptyState title="Nenhuma linha encontrada" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  {write && <th className="th w-8" aria-label="Selecionar" />}
                  <th className="th">Data</th>
                  <th className="th">Origem</th>
                  <th className="th">Histórico</th>
                  <th className="th">Conta</th>
                  <th className="th">Alíquota</th>
                  <th className="th">Rastreio</th>
                  <th className="th">Contato</th>
                  <th className="th text-right">Débito</th>
                  <th className="th text-right">Crédito</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {linhas.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    {write && (
                      <td className="td">
                        <input type="checkbox" name="ids" value={l.id} form="reclassificar" className="size-4 accent-brand-700" aria-label="Selecionar linha" />
                      </td>
                    )}
                    <td className="td tabular-nums">{formatDate(l.journal.date)}</td>
                    <td className="td text-slate-600">{origemDe(l.journal.sourceType)}</td>
                    <td className="td">{l.description || l.journal.narration}</td>
                    <td className="td">
                      {l.account.code} · {l.account.name}
                    </td>
                    <td className="td text-slate-600">{l.taxRateId ? nomeAliquota.get(l.taxRateId) : "—"}</td>
                    <td className="td text-slate-600">{[l.tracking1Id, l.tracking2Id].filter(Boolean).map((t) => nomeOpcao.get(t!) ?? "—").join(" · ") || "—"}</td>
                    <td className="td text-slate-600">{l.contact?.name ?? ""}</td>
                    <td className="td num">{l.debit ? formatBRL(l.debit) : ""}</td>
                    <td className="td num">{l.credit ? formatBRL(l.credit) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          {linhas.length === LIMITE && <p className="border-t px-4 py-2 text-[12px] text-slate-500">Mostrando as {LIMITE} linhas mais recentes. Refine os filtros para ver o resto.</p>}
        </div>
      </Page>
    </>
  );
}
