import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { endOfMonth, formatDate, toInput, today } from "@/lib/contabil/datas";
import { cronograma, type LinhaCronograma, type Metodo, type Rateio } from "@/lib/contabil/depreciacao";
import { paraCalculo, pendenciasDoRegistro } from "@/lib/servicos/ativos";
import { METODO_LABEL, RATEIO_LABEL, STATUS_ATIVO, vidaOuTaxa } from "@/lib/ativos/rotulos";
import { bankAccountsForSelect } from "@/lib/consultas";
import { PageHeader, Page, Alert, SummaryStrip, Stat } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { AtivoForm } from "@/components/ativos/ativo-form";
import { HistoricoAtivo } from "@/components/ativos/historico";
import { baixarAtivoAcao, desfazerBaixaAcao, salvarAtivo } from "@/app/acoes/ativos";

const texto = (c: number) => (c ? (c / 100).toFixed(2).replace(".", ",") : "");
const numero = (n: number | null) => (n === null ? "" : String(n).replace(".", ","));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await prisma.asset.findUnique({ where: { id }, select: { number: true, name: true } });
  return { title: a ? `${a.number} · ${a.name}` : "Ativo" };
}

export default async function Ativo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const write = canWrite(user.role);
  const a = await prisma.asset.findUnique({
    where: { id },
    include: { type: true, disposal: true, entries: { include: { run: true }, orderBy: [{ to: "desc" }, { run: { createdAt: "desc" } }] } },
  });
  if (!a) notFound();
  const [status, tom] = STATUS_ATIVO[a.status] ?? [a.status, "neutral"];
  const crumbs = [{ label: "Ativo imobilizado", href: `/contabilidade/ativos?aba=${a.status === "DRAFT" ? "rascunho" : a.status === "DISPOSED" ? "baixados" : "registrados"}` }];
  const origem = a.sourceDocumentLineId ? await prisma.documentLine.findUnique({ where: { id: a.sourceDocumentLineId }, include: { document: true } }) : null;
  const linkOrigem = origem && (
    <span>
      Origem:{" "}
      <Link href={`/compras/contas/${origem.documentId}`} className="link">
        {origem.document.number}
      </Link>
    </span>
  );

  if (a.status === "DRAFT" && write) {
    const tipos = await prisma.assetType.findMany({ orderBy: { name: "asc" } });
    const pendencias = pendenciasDoRegistro(a, a.type);
    return (
      <>
        <PageHeader crumbs={crumbs} title={`Editar ${a.number}`} badge={<Badge tone={tom}>{status}</Badge>} sub={linkOrigem} />
        <Page className="space-y-3">
          {pendencias.length > 0 && <Alert tone="warning">Para registrar: {pendencias.join(", ")}.</Alert>}
          <AtivoForm
            action={salvarAtivo}
            tipos={tipos}
            cancelHref="/contabilidade/ativos?aba=rascunho"
            ativo={{
              id: a.id,
              name: a.name,
              description: a.description,
              serial: a.serial,
              typeId: a.typeId ?? "",
              purchaseDate: toInput(a.purchaseDate),
              purchasePrice: texto(a.purchasePrice),
              startDate: toInput(a.startDate),
              warrantyUntil: toInput(a.warrantyUntil),
              method: a.method,
              rate: numero(a.rate),
              lifeMonths: numero(a.lifeMonths),
              averaging: a.averaging,
              residual: texto(a.residual),
            }}
          />
          <div className="max-w-3xl">
            <HistoricoAtivo assetId={a.id} />
          </div>
        </Page>
      </>
    );
  }

  const lancadas = a.entries.filter((e) => e.run.status === "POSTED");
  const depreciadoAte = lancadas[0]?.to ?? null;
  const fimDoAno = endOfMonth(new Date(Date.UTC(today().getUTCFullYear(), 11, 1, 12)));
  let linhas: LinhaCronograma[] = [];
  let erroCronograma = "";
  if (a.status !== "DRAFT") {
    try {
      linhas = cronograma(paraCalculo(a), a.disposal?.date ?? fimDoAno);
    } catch (e) {
      erroCronograma = e instanceof Error ? e.message : "Não foi possível calcular o cronograma.";
    }
  }
  const bancos = write && a.status === "REGISTERED" ? await bankAccountsForSelect() : [];
  const contas = a.type
    ? new Map((await prisma.account.findMany({ where: { id: { in: [a.type.assetAccountId, a.type.accumulatedAccountId, a.type.expenseAccountId] } } })).map((c) => [c.id, `${c.code} · ${c.name}`]))
    : new Map<string, string>();

  const acoes = write && (
    <>
      {a.status === "REGISTERED" && (
        <FormDialog
          title={`Baixar ou vender ${a.number}`}
          description="Antes da baixa o sistema deprecia até a data. Sem preço, o valor contábil vira perda."
          action={baixarAtivoAcao}
          submitLabel="Lançar baixa"
          trigger={<Button>Baixar ou vender</Button>}
        >
          <input type="hidden" name="id" value={a.id} />
          <Field label="Data da baixa">
            <Input type="date" name="date" defaultValue={toInput(today())} required />
          </Field>
          <Field label="Preço de venda (R$)" hint="Deixe vazio para baixa sem venda (perda, furto, descarte).">
            <Input name="price" placeholder="0,00" className="text-right" inputMode="decimal" />
          </Field>
          <Field label="Recebido em">
            <Select name="bankAccountId" defaultValue={bancos[0]?.id}>
              {bancos.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </FormDialog>
      )}
      {a.status === "DISPOSED" && (
        <ActionButton action={desfazerBaixaAcao} fields={{ id: a.id }} confirm="Desfazer a baixa? O lançamento será anulado e o ativo volta para Registrados.">
          Desfazer baixa
        </ActionButton>
      )}
    </>
  );

  const info: [string, React.ReactNode][] = [
    ["Tipo", a.type?.name ?? "—"],
    ["Data da compra", formatDate(a.purchaseDate) || "—"],
    ["Início da depreciação", formatDate(a.startDate ?? a.purchaseDate) || "—"],
    ["Método", METODO_LABEL[a.method as Metodo] ?? a.method],
    ["Vida útil ou taxa", vidaOuTaxa(a)],
    ["Rateio", RATEIO_LABEL[a.averaging as Rateio] ?? a.averaging],
    ["Valor residual", formatBRL(a.residual)],
    ["Série ou placa", a.serial || "—"],
    ["Garantia até", formatDate(a.warrantyUntil) || "—"],
  ];
  if (a.type) {
    info.push(["Conta do ativo", contas.get(a.type.assetAccountId) ?? "—"]);
    info.push(["Conta da depreciação acumulada", contas.get(a.type.accumulatedAccountId) ?? "—"]);
    info.push(["Conta da despesa", contas.get(a.type.expenseAccountId) ?? "—"]);
  }

  return (
    <>
      <PageHeader crumbs={crumbs} title={`${a.number} · ${a.name}`} badge={<Badge tone={tom}>{status}</Badge>} actions={acoes} sub={linkOrigem} />
      <Page narrow className="space-y-4">
        <SummaryStrip cols={4}>
          <Stat label="Custo" value={formatBRL(a.purchasePrice)} />
          <Stat label="Depreciação acumulada" value={formatBRL(a.accumulated)} />
          <Stat label="Valor contábil" value={formatBRL(a.purchasePrice - a.accumulated)} />
          <Stat label="Depreciado até" value={depreciadoAte ? formatDate(depreciadoAte) : "—"} />
        </SummaryStrip>

        {a.disposal && (
          <Card>
            <CardHeader title={a.disposal.price > 0 ? "Venda" : "Baixa"} />
            <CardBody className="grid gap-3 text-[13px] sm:grid-cols-5">
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Data</p>
                <p className="tabular-nums">{formatDate(a.disposal.date)}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Preço</p>
                <p className="tabular-nums">{formatBRL(a.disposal.price)}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Depreciação até a data</p>
                <p className="tabular-nums">{formatBRL(a.disposal.depreciation)}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">{a.disposal.gainLoss >= 0 ? "Ganho" : "Perda"}</p>
                <p className={`tabular-nums font-medium ${a.disposal.gainLoss < 0 ? "text-rose-700" : ""}`}>{formatBRL(Math.abs(a.disposal.gainLoss))}</p>
              </div>
              <div>
                <p className="text-[11.5px] font-semibold uppercase text-slate-500">Lançamento</p>
                <Link href={`/contabilidade/lancamentos/${a.disposal.journalId}`} className="link">
                  Ver lançamento
                </Link>
              </div>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Dados do ativo" />
          <CardBody>
            {a.description && <p className="mb-3 whitespace-pre-line text-[13px] text-slate-700">{a.description}</p>}
            <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-3">
              {info.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-[11.5px] font-semibold uppercase text-slate-500">{k}</dt>
                  <dd className="text-slate-800">{v}</dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Depreciação lançada" subtitle="entradas por rodada" />
          <CardBody className="px-0 pb-2">
            {a.entries.length === 0 ? (
              <p className="px-5 text-[13px] text-slate-500">Nenhuma rodada de depreciação incluiu este ativo ainda.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                <thead className="border-y bg-slate-50/80">
                  <tr>
                    <th className="th">Rodada até</th>
                    <th className="th">Período</th>
                    <th className="th">Situação</th>
                    <th className="th text-right">Valor</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {a.entries.map((e) => (
                    <tr key={e.id} className={e.run.status === "POSTED" ? "" : "text-slate-400"}>
                      <td className="td tabular-nums">{formatDate(e.run.toDate)}</td>
                      <td className="td tabular-nums">
                        {formatDate(e.from)} a {formatDate(e.to)}
                      </td>
                      <td className="td">{e.run.status === "POSTED" ? <Badge tone="success">Lançada</Badge> : <Badge tone="muted">Desfeita</Badge>}</td>
                      <td className="td num">{formatBRL(e.amount)}</td>
                      <td className="td text-right">
                        {e.run.journalId && (
                          <Link href={`/contabilidade/lancamentos/${e.run.journalId}`} className="link">
                            Lançamento
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Cronograma" subtitle={a.disposal ? "até a baixa" : `até ${formatDate(fimDoAno)}`} />
          <CardBody className="px-0 pb-2">
            {erroCronograma && <Alert tone="warning" className="mx-5">{erroCronograma}</Alert>}
            {a.status === "DRAFT" && <p className="px-5 text-[13px] text-slate-500">O cronograma aparece depois do registro.</p>}
            {linhas.length > 0 && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                  <thead className="border-y bg-slate-50/80">
                    <tr>
                      <th className="th">Mês</th>
                      <th className="th text-right">Depreciação</th>
                      <th className="th text-right">Acumulada</th>
                      <th className="th text-right">Valor contábil</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {linhas.map((l) => (
                      <tr key={l.mes.toISOString()} className={depreciadoAte && l.mes <= depreciadoAte ? "" : "text-slate-500"}>
                        <td className="td tabular-nums">{formatDate(l.mes)}</td>
                        <td className="td num">{formatBRL(l.valor)}</td>
                        <td className="td num">{formatBRL(l.acumulada)}</td>
                        <td className="td num">{formatBRL(l.valorContabil)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                <p className="px-5 pt-2 text-[12px] text-slate-500">Calculado pelo método do ativo desde o início. O que já foi lançado no razão está em “Depreciação lançada”.</p>
              </>
            )}
          </CardBody>
        </Card>

        <HistoricoAtivo assetId={a.id} />
      </Page>
    </>
  );
}
