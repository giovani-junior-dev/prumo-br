import Link from "next/link";
import { Search } from "lucide-react";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { ValorEmMoeda } from "./valor-moeda";
import { formatDate, today } from "@/lib/contabil/datas";
import { exportHref, TABS, type ListKind } from "@/lib/documentos/filtro";
import { consultarDocumentos } from "@/lib/documentos/lista";
import { displayStatus, isOverdue } from "@/lib/contabil/status";
import { DOC_META } from "@/lib/servicos/documentos";
import { lerColunas, limparQuery, visoesDe } from "@/lib/servicos/listas";
import { canWrite, currentUser } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { StatusBadge, Badge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/misc";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Paginacao } from "@/components/listas/paginacao";
import { ThOrdenavel } from "@/components/listas/th-ordenavel";
import { Colunas } from "@/components/listas/colunas";
import { Visoes } from "@/components/listas/visoes";
import { cn } from "@/lib/utils";
import { AcoesEmMassa } from "./massa";
import { Recorrencia } from "./acoes-vendas";
import { ehFrequencia, ROTULO_ACAO_RECORRENCIA, ROTULO_FREQUENCIA } from "@/lib/contabil/recorrencia";
import { acaoEmMassa } from "@/app/acoes/vendas";
import { acaoEmMassaContas } from "@/app/acoes/compras";
import { nomesDosAprovadores } from "@/lib/servicos/aprovacao";

type Kind = ListKind;
type Coluna = "referencia" | "emissao" | "vencimento" | "pago" | "devido" | "enviado" | "projeto" | "planejada";

/** Ações em massa de cada lista (as caixas de seleção só aparecem para quem grava). */
const ACOES_MASSA: Record<Kind, { op: string; rotulo: string; confirmar?: string }[]> = {
  QUOTE: [
    { op: "recusar", rotulo: "Recusar", confirmar: "Marcar os orçamentos selecionados como recusados?" },
    { op: "faturado", rotulo: "Marcar como faturado", confirmar: "Marcar os orçamentos aceitos selecionados como faturados, sem gerar fatura?" },
    { op: "enviar", rotulo: "Enviar por e-mail", confirmar: "Enviar os orçamentos selecionados por e-mail, com PDF e link?" },
  ],
  INVOICE: [{ op: "enviar", rotulo: "Enviar por e-mail", confirmar: "Enviar as faturas selecionadas por e-mail, com PDF e link? Rascunhos e contatos sem e-mail ficam de fora." }],
  // spec 07: data planejada [X08] e pagamento em lote [X06]
  BILL: [
    { op: "data", rotulo: "Definir data de pagamento" },
    { op: "lote", rotulo: "Pagar em lote" },
  ],
  PURCHASE_ORDER: [],
};

/** Colunas opcionais de cada lista (rótulo) e as que aparecem por padrão. */
function colunasDe(kind: Kind): { opcoes: { chave: Coluna; rotulo: string }[]; padrao: Coluna[] } {
  const compra = kind === "BILL" || kind === "PURCHASE_ORDER";
  const rotulos: Record<Coluna, string> = {
    referencia: compra ? "Referência" : "Ref.",
    emissao: kind === "PURCHASE_ORDER" ? "Data do pedido" : "Data",
    vencimento: kind === "QUOTE" ? "Validade" : kind === "PURCHASE_ORDER" ? "Entrega" : "Vencimento",
    pago: "Pago",
    devido: "Devido",
    enviado: kind === "PURCHASE_ORDER" ? "Enviado" : "Enviada",
    projeto: "Projeto",
    planejada: "Data planejada",
  };
  const chaves: Record<Kind, Coluna[]> = {
    INVOICE: ["referencia", "emissao", "vencimento", "pago", "devido", "enviado", "projeto"],
    BILL: ["referencia", "emissao", "vencimento", "planejada", "pago", "devido", "projeto"],
    QUOTE: ["referencia", "emissao", "vencimento", "projeto"],
    PURCHASE_ORDER: ["referencia", "emissao", "vencimento", "enviado", "projeto"],
  };
  return { opcoes: chaves[kind].map((chave) => ({ chave, rotulo: rotulos[chave] })), padrao: chaves[kind].filter((c) => c !== "projeto") };
}

export async function DocumentList({ kind, base, sp }: { kind: Kind; base: string; sp: Record<string, string> }) {
  const user = await currentUser();
  const tabs = TABS[kind];
  const listaKey = `docs:${kind}`;
  const hoje = today();
  const { opcoes, padrao } = colunasDe(kind);

  const [{ tab, q, lista, docs, total, somaTotal, somaDevido }, counts, visiveis, visoes] = await Promise.all([
    consultarDocumentos(kind, sp),
    Promise.all(tabs.map((t) => prisma.document.count({ where: t.where }))),
    lerColunas(user.id, listaKey, padrao),
    visoesDe(user.id, listaKey),
  ]);
  const ver = (c: Coluna) => visiveis.includes(c) && opcoes.some((o) => o.chave === c);
  const rotulo = (c: Coluna) => opcoes.find((o) => o.chave === c)?.rotulo ?? c;
  const isInvoiceLike = kind === "INVOICE" || kind === "BILL";
  const statusKind = (t: string) => (t === "CREDIT_NOTE" ? "CREDIT_NOTE" : kind);
  const queryAtual = limparQuery(new URLSearchParams(Object.entries(sp).filter(([, v]) => v)).toString());
  const th = { base, sp, lista };
  const massa = canWrite(user.role) ? ACOES_MASSA[kind] : [];
  // spec 07 [X07]: na aba Aguardando aprovação de compras, quem deve aprovar cada documento.
  const aprovadores = (kind === "BILL" || kind === "PURCHASE_ORDER") && tab.key === "aprovacao" ? await nomesDosAprovadores(docs) : null;
  const formMassa = `massa-${kind}`;

  return (
    <>
      <div className="border-b bg-white">
        <div className="mx-auto max-w-[1500px] px-6">
          <Tabs
            active={tab.key}
            items={tabs.map((t, i) => ({ key: t.key, label: t.label, href: `${base}?aba=${t.key}`, count: i === 0 ? undefined : counts[i] || undefined }))}
          />
        </div>
      </div>
      <div className="mx-auto max-w-[1500px] px-6 py-5">
        <div className="card">
          <form className="flex flex-wrap items-end gap-3 border-b p-3" action={base}>
            <input type="hidden" name="aba" value={tab.key} />
            {sp.ordem && <input type="hidden" name="ordem" value={sp.ordem} />}
            {sp.dir && <input type="hidden" name="dir" value={sp.dir} />}
            {sp.tamanho && <input type="hidden" name="tamanho" value={sp.tamanho} />}
            <label className="relative min-w-[260px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-slate-400" />
              <Input name="q" defaultValue={q} placeholder="Buscar por contato, número, referência ou valor" className="pl-8" />
            </label>
            {(kind === "BILL" || kind === "PURCHASE_ORDER" || kind === "INVOICE") && (
              <>
                <label>
                  <span className="field-label">De</span>
                  <Input type="date" name="inicio" defaultValue={sp.inicio ?? ""} className="w-[150px]" />
                </label>
                <label>
                  <span className="field-label">Até</span>
                  <Input type="date" name="fim" defaultValue={sp.fim ?? ""} className="w-[150px]" />
                </label>
                <label>
                  <span className="field-label">Tipo de data</span>
                  <Select name="campo" defaultValue={sp.campo ?? "emissao"} className="w-[140px]">
                    <option value="emissao">Emissão</option>
                    <option value="vencimento">{kind === "PURCHASE_ORDER" ? "Entrega" : "Vencimento"}</option>
                  </Select>
                </label>
              </>
            )}
            {kind === "INVOICE" && (
              <div className="flex flex-col gap-1 self-center text-[12.5px] text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="naoEnviadas" value="1" defaultChecked={sp.naoEnviadas === "1"} className="size-3.5 accent-brand-700" />
                  Só não enviadas
                </label>
                {tab.key === tabs[0].key && (
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" name="anuladas" value="1" defaultChecked={sp.anuladas === "1"} className="size-3.5 accent-brand-700" />
                    Incluir anuladas
                  </label>
                )}
              </div>
            )}
            <Button type="submit" variant="outline">
              Filtrar
            </Button>
            {(q || sp.inicio || sp.fim || sp.naoEnviadas || sp.anuladas) && (
              <Link href={`${base}?aba=${tab.key}`} className="link self-center text-[12.5px]">
                Limpar
              </Link>
            )}
          </form>
          <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-2 text-[12px] text-slate-500">
            {massa.length > 0 && docs.length > 0 && (
              <div className="mr-auto">
                <AcoesEmMassa
                  formId={formMassa}
                  acoes={massa}
                  action={kind === "BILL" ? acaoEmMassaContas : acaoEmMassa}
                  campos={kind === "BILL" ? <Input type="date" name="plannedPaymentDate" aria-label="Data planejada de pagamento" className="h-8 w-[150px]" /> : undefined}
                />
              </div>
            )}
            <span>
              {total} {total === 1 ? "item" : "itens"}
            </span>
            <span>·</span>
            <span>{isInvoiceLike ? `Devido ${formatBRL(somaDevido)}` : `Total ${formatBRL(somaTotal)}`}</span>
            <a href={exportHref(kind, { ...sp, aba: tab.key })} className="link">
              Exportar CSV
            </a>
            <Visoes
              lista={listaKey}
              base={base}
              query={queryAtual}
              visoes={visoes.map((v) => ({ id: v.id, name: v.name, query: v.query, shared: v.shared, minha: v.userId === user.id }))}
              podeCompartilhar={canWrite(user.role)}
            />
            <Colunas lista={listaKey} opcoes={opcoes} visiveis={visiveis} />
          </div>
          {docs.length === 0 ? (
            <EmptyState
              title="Nenhum documento encontrado"
              description={q ? "Tente outra busca ou limpe os filtros." : lista.pagina > 1 ? "Esta página está vazia. Volte para a primeira página." : "Quando houver documentos neste status, eles aparecem aqui."}
            />
          ) : tab.key === "recorrentes" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-y bg-slate-50/80">
                  <tr>
                    <th className="th">Número</th>
                    <th className="th">{kind === "BILL" ? "Fornecedor" : "Cliente"}</th>
                    <th className="th">Próxima emissão</th>
                    <th className="th">Frequência</th>
                    <th className="th">Ao gerar</th>
                    <th className="th">Termina em</th>
                    <th className="th text-right">Valor</th>
                    <th className="th">Situação</th>
                    {canWrite(user.role) && <th className="th" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {docs.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="td whitespace-nowrap">
                        <Link href={`${DOC_META[d.type as keyof typeof DOC_META].base}/${d.id}`} className="link font-medium">
                          {d.number}
                        </Link>
                      </td>
                      <td className="td">{d.contact.name}</td>
                      <td className="td tabular-nums">{d.nextRunDate ? formatDate(d.nextRunDate) : "—"}</td>
                      <td className="td">{ehFrequencia(d.frequency) ? ROTULO_FREQUENCIA[d.frequency] : "Mensal"}</td>
                      <td className="td">{ROTULO_ACAO_RECORRENCIA[d.recurringAction as keyof typeof ROTULO_ACAO_RECORRENCIA] ?? d.recurringAction}</td>
                      <td className="td tabular-nums">{d.endDate ? formatDate(d.endDate) : "Sem fim"}</td>
                      <td className="td num font-medium">{formatBRL(d.total)}</td>
                      <td className="td">
                        <Badge tone={d.recurringPaused ? "warning" : d.nextRunDate ? "violet" : "neutral"}>{d.recurringPaused ? "Pausada" : d.nextRunDate ? "Ativa" : "Encerrada"}</Badge>
                      </td>
                      {canWrite(user.role) && (
                        <td className="td">
                          <div className="flex justify-end gap-1.5">
                            <Recorrencia doc={d} size="sm" />
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-y bg-slate-50/80">
                  <tr>
                    {massa.length > 0 && <th className="w-8" />}
                    <ThOrdenavel {...th} ordem="numero">
                      Número
                    </ThOrdenavel>
                    {kind !== "BILL" && kind !== "PURCHASE_ORDER" && ver("referencia") && <th className="th">{rotulo("referencia")}</th>}
                    <ThOrdenavel {...th} ordem="contato">
                      {kind === "BILL" || kind === "PURCHASE_ORDER" ? "Fornecedor" : "Cliente"}
                    </ThOrdenavel>
                    {(kind === "BILL" || kind === "PURCHASE_ORDER") && ver("referencia") && <th className="th">{rotulo("referencia")}</th>}
                    {ver("emissao") && (
                      <ThOrdenavel {...th} ordem="emissao">
                        {rotulo("emissao")}
                      </ThOrdenavel>
                    )}
                    {ver("vencimento") && (
                      <ThOrdenavel {...th} ordem="vencimento">
                        {rotulo("vencimento")}
                      </ThOrdenavel>
                    )}
                    {ver("planejada") && <th className="th">{rotulo("planejada")}</th>}
                    {ver("projeto") && <th className="th">Projeto</th>}
                    {ver("pago") && <th className="th text-right">Pago</th>}
                    {ver("devido") && (
                      <ThOrdenavel {...th} ordem="devido" className="text-right">
                        Devido
                      </ThOrdenavel>
                    )}
                    {!isInvoiceLike && (
                      <ThOrdenavel {...th} ordem="total" className="text-right">
                        Valor
                      </ThOrdenavel>
                    )}
                    <ThOrdenavel {...th} ordem="status">
                      Status
                    </ThOrdenavel>
                    {ver("enviado") && <th className="th">{rotulo("enviado")}</th>}
                    {aprovadores && <th className="th">Quem aprova</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {docs.map((d) => {
                    const st = displayStatus(d, hoje);
                    const late = isInvoiceLike && isOverdue(d, hoje);
                    const link = `${DOC_META[d.type as keyof typeof DOC_META].base}/${d.id}`;
                    return (
                      <tr key={d.id} className="hover:bg-slate-50/70">
                        {massa.length > 0 && (
                          <td className="td w-8">
                            <input type="checkbox" name="ids" value={d.id} form={formMassa} aria-label={`Selecionar ${d.number}`} className="size-3.5 accent-brand-700" />
                          </td>
                        )}
                        <td className="td whitespace-nowrap">
                          <Link href={link} className="link font-medium">
                            {d.number}
                          </Link>
                          {d.type === "CREDIT_NOTE" && (
                            <Badge tone="violet" className="ml-1.5">
                              NC
                            </Badge>
                          )}
                        </td>
                        {kind !== "BILL" && kind !== "PURCHASE_ORDER" && ver("referencia") && <td className="td max-w-[180px] truncate text-slate-600">{d.reference}</td>}
                        <td className="td">
                          <Link href={`/contatos/${d.contactId}`} className="font-medium text-slate-800 hover:underline">
                            {d.contact.name}
                          </Link>
                        </td>
                        {(kind === "BILL" || kind === "PURCHASE_ORDER") && ver("referencia") && <td className="td text-slate-600">{d.reference}</td>}
                        {ver("emissao") && <td className="td whitespace-nowrap tabular-nums">{formatDate(d.issueDate)}</td>}
                        {ver("vencimento") && <td className={cn("td whitespace-nowrap tabular-nums", late && "font-medium text-rose-700")}>{formatDate(d.dueDate)}</td>}
                        {ver("planejada") && <td className="td whitespace-nowrap tabular-nums text-slate-600">{formatDate(d.plannedPaymentDate)}</td>}
                        {ver("projeto") && (
                          <td className="td max-w-[180px] truncate">
                            {d.project && (
                              <Link href={`/projetos/${d.project.id}`} className="link">
                                {d.project.name}
                              </Link>
                            )}
                          </td>
                        )}
                        {ver("pago") && <td className="td num">{formatBRL(d.amountPaid)}</td>}
                        {ver("devido") && (
                          <td className="td num font-medium">
                            <ValorEmMoeda cents={d.type === "CREDIT_NOTE" ? -d.amountDue : d.amountDue} moeda={d.currency} taxa={d.exchangeRate} />
                          </td>
                        )}
                        {!isInvoiceLike && (
                          <td className="td num font-medium">
                            <ValorEmMoeda cents={d.total} moeda={d.currency} taxa={d.exchangeRate} />
                          </td>
                        )}
                        <td className="td">
                          <StatusBadge kind={statusKind(d.type)} status={st} />
                          {d.recurring && (
                            <Badge tone="neutral" className="ml-1">
                              Recorrente
                            </Badge>
                          )}
                        </td>
                        {ver("enviado") && <td className="td text-[12px] font-medium text-emerald-700">{d.sentAt ? rotulo("enviado") : ""}</td>}
                        {aprovadores && <td className="td text-[12.5px] text-slate-600">{aprovadores.get(d.id) ?? "Administrador ou financeiro"}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Paginacao base={base} sp={sp} lista={lista} total={total} />
        </div>
      </div>
    </>
  );
}
