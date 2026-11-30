"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import * as DM from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Columns3, Eye, GripVertical, Hash, Loader2, Plus, Trash2 } from "lucide-react";
import { computeTotals, type TaxMode, type TaxRateInput } from "@/lib/contabil/totais";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { addLines, aliquotasDaLinha, allowedTaxIds, contasDaLinha, ehLinhaDeCredito, defaultTaxFor, lineFromItem, moveLine, semImpostoComCredito, taxOnAccountChange } from "@/lib/documentos/linhas";
import type { ActionState } from "@/lib/acao";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { FormAcao, FormMessage, useAcaoSemReset } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { COLUNAS_EDITOR, type ColunaEditor } from "@/lib/documentos/colunas-editor";
import { ACOES_RECORRENCIA, LISTA_FREQUENCIAS, ROTULO_ACAO_RECORRENCIA, ROTULO_FREQUENCIA } from "@/lib/contabil/recorrencia";
import { salvarColunasEditor } from "@/app/acoes/vendas";
import { ultimosItensAcao } from "@/app/acoes/compras";
import { LIMITES } from "@/lib/limites";

export interface EditorLine {
  itemId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  accountId: string;
  taxRateId: string;
  projectId: string;
  costCenter: string;
  tracking1Id: string;
  tracking2Id: string;
  /** spec 07 [CP18]: linha de conta a pagar a repassar ao cliente */
  billable?: boolean;
  billableContactId?: string;
  /** spec 07: na fatura de repasse, a origem da linha (volta ao "a faturar" se a linha sair) */
  repasseOrigem?: string;
}

/** Categoria de rastreio ativa: vira uma coluna do editor (posição 1 → tracking1Id, 2 → tracking2Id). */
export interface CategoriaRastreio {
  id: string;
  name: string;
  position: number;
  options: { id: string; name: string }[];
}

export interface EditorDoc {
  id?: string;
  number?: string;
  sourceId?: string;
  themeId?: string;
  contactId: string;
  issueDate: string;
  dueDate: string;
  reference: string;
  taxMode: TaxMode;
  currency: string;
  exchangeRate?: string; // spec 03: cotação do documento (moeda estrangeira)
  recurring: boolean;
  frequency: string;
  /** spec 05 [V10]: yyyy-mm-dd; vazio = calcula pela frequência */
  nextRunDate?: string;
  endDate?: string;
  recurringAction?: string;
  recurringPaused?: boolean;
  dueDays?: string;
  projectId: string;
  terms: string;
  lines: EditorLine[];
}

export interface EditorProps {
  type: "INVOICE" | "CREDIT_NOTE" | "QUOTE" | "PURCHASE_ORDER" | "BILL";
  doc: EditorDoc;
  contacts: { id: string; name: string; paymentTerms: number | null }[];
  items: { id: string; code: string; name: string; description: string; price: number; accountId: string | null; taxRateId: string | null }[];
  accounts: { id: string; code: string; name: string; taxRateId: string | null }[];
  taxRates: (TaxRateInput & { kind: string })[];
  /** spec 13: alíquotas técnicas (CREDITO_NFE_*) e conta 1.1.20 das linhas de crédito da NF-e */
  creditoNFe?: { aliquotas: string[]; conta: string | null };
  projects: { id: string; name: string }[];
  tracking: CategoriaRastreio[];
  currencies: { code: string; name: string; rate?: number }[];
  defaultTerms: number;
  nextNumber: string;
  defaultAccountId: string;
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  cancelHref: string;
  /** Colunas visíveis (preferência do usuário, UserPreference editor:colunas). */
  colunas?: ColunaEditor[];
  /** Temas de documento [V17]; vazio = o padrão. */
  temas?: { id: string; name: string; isDefault: boolean }[];
  /** "aprovada": edição de documento já aprovado [V25]; só o botão "Salvar alterações". */
  modo?: "normal" | "aprovada";
  /** spec 07: clientes para o repasse das linhas faturáveis (só conta a pagar). */
  clientes?: { id: string; name: string }[];
  /** spec 13 (N6): conta a pagar criada da NF-e (tem a chave da nota). */
  daNFe?: boolean;
}

function emptyLine(accountId: string): EditorLine {
  return { itemId: "", description: "", quantity: "1", unitPrice: "", discountPct: "", accountId, taxRateId: "", projectId: "", costCenter: "", tracking1Id: "", tracking2Id: "" };
}

const FORM_EDITOR = "editor-documento";

/** Depois de salvar: "" fica no documento, "nova" abre outro em branco, "proxima" abre o próximo a aprovar [V19]. */
function marcarThen(then: string) {
  const campo = document.querySelector<HTMLInputElement>(`#${FORM_EDITOR} input[name="then"]`);
  if (campo) campo.value = then;
}

function IntentButton({ intent, enviando, children, variant = "outline" }: { intent: string; enviando: boolean; children: React.ReactNode; variant?: "default" | "outline" }) {
  return (
    <Button type="submit" name="intent" value={intent} variant={variant} disabled={enviando} onClick={() => marcarThen("")}>
      {enviando && <Loader2 className="animate-spin" />}
      {children}
    </Button>
  );
}

export function DocumentEditor(p: EditorProps) {
  const [doc, setDoc] = useState<EditorDoc>(p.doc);
  const { state, onSubmit: enviar, pending } = useAcaoSemReset(p.action, undefined);
  const [intentEnviada, setIntentEnviada] = useState<string | null>(null);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    setIntentEnviada(((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? null);
    enviar(e);
  };
  const isSale = p.type === "INVOICE" || p.type === "CREDIT_NOTE" || p.type === "QUOTE";
  const contactLabel = isSale ? "Cliente" : "Fornecedor";
  const dueLabel = p.type === "QUOTE" ? "Validade" : p.type === "PURCHASE_ORDER" ? "Entrega prevista" : "Vencimento";

  const allowedTaxes = allowedTaxIds(p.taxRates, isSale);
  const ratesForType = p.taxRates.filter((r) => allowedTaxes.includes(r.id));
  const tecnicas = p.creditoNFe?.aliquotas ?? [];
  // spec 13 (N2, S8): conta a pagar com crédito da NF-e: trocar a conta não puxa a alíquota da nova conta;
  // linha nova e produto começam sem imposto
  const comCreditoNFe = doc.lines.some((l) => ehLinhaDeCredito(l, tecnicas));
  const newLine = (): EditorLine => semImpostoComCredito({ ...emptyLine(p.defaultAccountId), taxRateId: defaultTaxFor(p.defaultAccountId, p.accounts, allowedTaxes) }, comCreditoNFe);

  const set = <K extends keyof EditorDoc>(k: K, v: EditorDoc[K]) => setDoc((d) => ({ ...d, [k]: v }));

  // Colunas visíveis: escondida mantém o valor da linha (o padrão); a escolha fica salva para o usuário.
  const [vis, setVis] = useState<ColunaEditor[]>(p.colunas ?? COLUNAS_EDITOR.map((c) => c.chave));
  const [, salvandoColunas] = useTransition();
  const ver = (c: ColunaEditor) => vis.includes(c);
  const alternarColuna = (c: ColunaEditor) => {
    const nova = ver(c) ? vis.filter((x) => x !== c) : COLUNAS_EDITOR.map((x) => x.chave).filter((x) => x === c || vis.includes(x));
    setVis(nova);
    const fd = new FormData();
    nova.forEach((x) => fd.append("colunas", x));
    salvandoColunas(async () => {
      await salvarColunasEditor(undefined, fd);
    });
  };
  const rastreioVisivel = (c: CategoriaRastreio) => ver(c.position === 1 ? "rastreio1" : "rastreio2");

  // Reordenar linhas: arrastar pela alça ou Alt+↑/↓ na linha com foco.
  const dragFrom = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const move = (from: number, to: number) => setDoc((d) => ({ ...d, lines: moveLine(d.lines, from, to) }));
  const onRowKey = (e: React.KeyboardEvent<HTMLTableRowElement>, i: number) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const to = e.key === "ArrowUp" ? i - 1 : i + 1;
    if (to < 0 || to >= doc.lines.length) return;
    e.preventDefault();
    const cell = (e.target as HTMLElement).closest("td");
    const col = cell?.parentElement ? Array.from(cell.parentElement.children).indexOf(cell) : 1;
    move(i, to);
    requestAnimationFrame(() => (body.current?.rows[to]?.cells[col]?.querySelector("input, select, textarea, button") as HTMLElement | null)?.focus());
  };
  const onDrop = (i: number) => {
    if (dragFrom.current !== null) move(dragFrom.current, i);
    dragFrom.current = null;
    setDragOver(null);
  };
  const setLine = (i: number, patch: Partial<EditorLine>) => setDoc((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  // spec 07 [X13]: "Trazer últimos itens deste fornecedor" copia as linhas da conta mais recente e foca na primeira.
  const [trazendo, trazer] = useTransition();
  const [avisoUltimos, setAvisoUltimos] = useState("");
  const trazerUltimos = () => {
    if (!doc.contactId) return setAvisoUltimos("Escolha o fornecedor primeiro.");
    trazer(async () => {
      const ls = await ultimosItensAcao(doc.contactId);
      if (!ls.length) return setAvisoUltimos("Este fornecedor ainda não tem conta a pagar.");
      setAvisoUltimos("");
      const preenchidas = doc.lines.filter((l) => l.description.trim() || l.unitPrice);
      const novas: EditorLine[] = ls.map((l) => ({
        itemId: l.itemId ?? "",
        description: l.description,
        quantity: String(l.quantity).replace(".", ","),
        unitPrice: (l.unitPrice / 100).toFixed(2).replace(".", ","),
        discountPct: l.discountPct ? String(l.discountPct).replace(".", ",") : "",
        accountId: l.accountId ?? p.defaultAccountId,
        taxRateId: l.taxRateId && allowedTaxes.includes(l.taxRateId) ? l.taxRateId : "",
        projectId: l.projectId ?? "",
        costCenter: "",
        tracking1Id: l.tracking1Id ?? "",
        tracking2Id: l.tracking2Id ?? "",
      }));
      setDoc((d) => ({ ...d, lines: [...preenchidas, ...novas] }));
      requestAnimationFrame(() => (body.current?.rows[preenchidas.length]?.querySelector("input, textarea") as HTMLElement | null)?.focus());
    });
  };
  // spec 07 [X12]: avisos de conta duplicada; "Salvar mesmo assim" reenvia com confirmarAvisos=1.
  const confirmarAvisos = useRef<HTMLInputElement>(null);
  const ultimoIntent = useRef("draft");

  const parsed = doc.lines.map((l) => ({
    quantity: Number(l.quantity.replace(",", ".")) || 0,
    unitPrice: parseBRL(l.unitPrice) ?? 0,
    discountPct: Number(l.discountPct.replace(",", ".")) || 0,
    taxRateId: l.taxRateId || null,
  }));
  const totals = useMemo(() => computeTotals(parsed, doc.taxMode, p.taxRates), [JSON.stringify(parsed), doc.taxMode, p.taxRates]); // eslint-disable-line react-hooks/exhaustive-deps

  const payload = JSON.stringify({
    ...doc,
    type: p.type,
    lines: doc.lines
      .map((l, i) => ({ ...l, ...parsed[i] }))
      .filter((l) => l.description.trim() || l.unitPrice),
  });

  const pickItem = (i: number, itemId: string) => {
    const it = p.items.find((x) => x.id === itemId);
    if (!it) return setLine(i, { itemId: "" });
    setLine(i, semImpostoComCredito(lineFromItem(it, doc.lines[i].accountId, p.accounts, allowedTaxes), comCreditoNFe));
  };

  const pickAccount = (i: number, accountId: string) => setLine(i, { accountId, taxRateId: taxOnAccountChange(doc.lines[i], accountId, p.accounts, allowedTaxes, comCreditoNFe) });

  const pickContact = (id: string) => {
    const c = p.contacts.find((x) => x.id === id);
    set("contactId", id);
    if (c && doc.issueDate && (p.type === "INVOICE" || p.type === "BILL")) {
      const terms = c.paymentTerms ?? p.defaultTerms;
      const d = new Date(doc.issueDate + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + terms);
      set("dueDate", d.toISOString().slice(0, 10));
    }
  };

  return (
    <FormAcao
      onSubmit={onSubmit}
      pending={pending}
      className="space-y-4"
      id={FORM_EDITOR}
      onClickCapture={(e) => {
        const b = (e.target as HTMLElement).closest("button[name=intent]") as HTMLButtonElement | null;
        if (b && b.dataset.confirmar !== "1") {
          ultimoIntent.current = b.value;
          if (confirmarAvisos.current) confirmarAvisos.current.value = "";
        }
      }}
    >
      <input type="hidden" name="payload" value={payload} />
      <input type="hidden" name="then" defaultValue="" />
      <input type="hidden" name="confirmarAvisos" defaultValue="" ref={confirmarAvisos} />
      <div className="card p-5">
        <div className="grid gap-x-4 gap-y-3 md:grid-cols-3 xl:grid-cols-6">
          <label className="xl:col-span-2">
            <span className="field-label">{contactLabel}</span>
            <Select value={doc.contactId} onChange={(e) => pickContact(e.target.value)} required>
              <option value="">Escolha…</option>
              {p.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">Emissão</span>
            <Input type="date" value={doc.issueDate} onChange={(e) => set("issueDate", e.target.value)} required />
          </label>
          <label>
            <span className="field-label">{dueLabel}</span>
            <Input type="date" value={doc.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
          </label>
          <label>
            <span className="field-label">Número</span>
            <span className="relative block">
              <Hash className="pointer-events-none absolute left-2 top-2 size-4 text-slate-400" />
              <Input value={doc.number ?? p.nextNumber} readOnly className="bg-slate-50 pl-7 text-slate-600" title="Numeração automática" />
            </span>
          </label>
          <label>
            <span className="field-label">Referência</span>
            <Input value={doc.reference} onChange={(e) => set("reference", e.target.value)} placeholder="Pedido, contrato…" maxLength={LIMITES.referencia} />
          </label>
          <label>
            <span className="field-label">Moeda</span>
            <Select
              value={doc.currency}
              onChange={(e) => {
                set("currency", e.target.value);
                set("exchangeRate", String(p.currencies.find((c) => c.code === e.target.value)?.rate ?? "").replace(".", ","));
              }}
            >
              {p.currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
          </label>
          {doc.currency !== "BRL" && (
            <label>
              <span className="field-label">Cotação (R$ por 1 {doc.currency})</span>
              <Input value={doc.exchangeRate ?? ""} onChange={(e) => set("exchangeRate", e.target.value)} inputMode="decimal" className="text-right" placeholder="Cotação da moeda" />
            </label>
          )}
          <label>
            <span className="field-label">Impostos</span>
            <Select value={doc.taxMode} onChange={(e) => set("taxMode", e.target.value as TaxMode)} disabled={comCreditoNFe} title={comCreditoNFe ? "Conta com crédito da NF-e: imposto incluso" : undefined}>
              <option value="EXCLUSIVE">Imposto por fora</option>
              <option value="INCLUSIVE">Imposto incluso no preço</option>
              <option value="NONE">Sem impostos</option>
            </Select>
          </label>
          {p.temas && p.temas.length > 0 && (
            <label>
              <span className="field-label">Tema</span>
              <Select value={doc.themeId ?? ""} onChange={(e) => set("themeId", e.target.value)}>
                <option value="">Padrão ({p.temas.find((t) => t.isDefault)?.name ?? "—"})</option>
                {p.temas
                  .filter((t) => !t.isDefault)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          <label>
            <span className="field-label">Projeto</span>
            <Select value={doc.projectId} onChange={(e) => set("projectId", e.target.value)}>
              <option value="">Nenhum</option>
              {p.projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </label>
          {(p.type === "INVOICE" || p.type === "BILL") && (
            <div className="flex items-end gap-2 xl:col-span-2">
              <label className="flex h-8 items-center gap-2 text-[13px] text-slate-700">
                <input
                  type="checkbox"
                  checked={doc.recurring}
                  onChange={(e) => set("recurring", e.target.checked)}
                  // spec 13 (N6): conta da NF-e não vira recorrente (desmarcar continua livre, para modelo antigo)
                  disabled={!doc.recurring && (p.daNFe || comCreditoNFe)}
                  title={p.daNFe || comCreditoNFe ? "Conta a pagar da NF-e não pode ser recorrente" : undefined}
                  className="size-4 accent-brand-700"
                />
                Recorrente
              </label>
              {doc.recurring && (
                <Select value={doc.frequency || "MENSAL"} onChange={(e) => set("frequency", e.target.value)} className="w-36" aria-label="Frequência">
                  {LISTA_FREQUENCIAS.map((f) => (
                    <option key={f} value={f}>
                      {ROTULO_FREQUENCIA[f]}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          )}
          {doc.recurring && (p.type === "INVOICE" || p.type === "BILL") && (
            <div className="grid gap-x-4 gap-y-3 rounded-md border border-violet-200 bg-violet-50/40 p-3 md:col-span-3 md:grid-cols-4 xl:col-span-6">
              <label>
                <span className="field-label">Próxima emissão</span>
                <Input type="date" value={doc.nextRunDate ?? ""} onChange={(e) => set("nextRunDate", e.target.value)} title="Vazio: um período depois da emissão" />
              </label>
              <label>
                <span className="field-label">Ao gerar</span>
                <Select value={doc.recurringAction || "DRAFT"} onChange={(e) => set("recurringAction", e.target.value)}>
                  {ACOES_RECORRENCIA.filter((a) => a !== "APPROVE_SEND" || p.type === "INVOICE").map((a) => (
                    <option key={a} value={a}>
                      {ROTULO_ACAO_RECORRENCIA[a]}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span className="field-label">Vencimento (dias após a emissão)</span>
                <Input inputMode="numeric" value={doc.dueDays ?? ""} onChange={(e) => set("dueDays", e.target.value.replace(/\D/g, ""))} placeholder="Prazo do contato" />
              </label>
              <label>
                <span className="field-label">Termina em</span>
                <Input type="date" value={doc.endDate ?? ""} onChange={(e) => set("endDate", e.target.value)} title="Vazio: sem fim" />
              </label>
            </div>
          )}
        </div>

        <div className="mt-5 overflow-x-auto rounded-md border">
          <table className="w-full min-w-[1100px] text-[13px]">
            <thead className="border-b bg-slate-50">
              <tr>
                <th className="w-6" />
                {ver("item") && <th className="th w-[150px]">Item</th>}
                <th className="th">Descrição</th>
                <th className="th w-[70px] text-right">Qtd.</th>
                <th className="th w-[110px] text-right">Preço</th>
                {ver("desconto") && <th className="th w-[70px] text-right">Desc. %</th>}
                {ver("conta") && <th className="th w-[170px]">Conta</th>}
                {ver("aliquota") && <th className="th w-[170px]">Alíquota</th>}
                {ver("imposto") && <th className="th w-[100px] text-right">Imposto</th>}
                {ver("projeto") && <th className="th w-[150px]">Projeto</th>}
                {p.tracking.filter(rastreioVisivel).map((c) => (
                  <th key={c.id} className="th w-[140px]">
                    {c.name}
                  </th>
                ))}
                {p.type === "BILL" && <th className="th w-[170px]">Faturável a</th>}
                <th className="th w-[120px] text-right">Valor ({doc.currency})</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y" ref={body}>
              {doc.lines.map((l, i) => (
                <tr
                  key={i}
                  className={cn("align-top", dragOver === i && "bg-brand-50/60")}
                  onKeyDown={(e) => onRowKey(e, i)}
                  onDragOver={(e) => {
                    if (dragFrom.current === null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDragOver(i);
                  }}
                  onDragLeave={() => setDragOver((o) => (o === i ? null : o))}
                  onDrop={(e) => {
                    e.preventDefault();
                    onDrop(i);
                  }}
                >
                  <td className="pt-2.5">
                    <span
                      draggable
                      onDragStart={(e) => {
                        dragFrom.current = i;
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(i));
                      }}
                      onDragEnd={() => {
                        dragFrom.current = null;
                        setDragOver(null);
                      }}
                      className="block cursor-grab text-slate-400 hover:text-slate-600 active:cursor-grabbing"
                      title="Arraste para mudar a ordem (ou Alt+↑ e Alt+↓)"
                      aria-label="Arrastar linha"
                    >
                      <GripVertical className="size-4" />
                    </span>
                  </td>
                  {ver("item") && (
                    <td className="p-1">
                      <Select value={l.itemId} onChange={(e) => pickItem(i, e.target.value)} aria-label="Item">
                        <option value="">—</option>
                        {p.items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.code} · {it.name}
                          </option>
                        ))}
                      </Select>
                    </td>
                  )}
                  <td className="p-1">
                    <Textarea rows={1} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} className="min-h-8 py-1" aria-label="Descrição" maxLength={LIMITES.descricao} />
                  </td>
                  <td className="p-1">
                    <Input inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} className="text-right" aria-label="Quantidade" />
                  </td>
                  <td className="p-1">
                    <Input inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} className="text-right" placeholder="0,00" aria-label="Preço" />
                  </td>
                  {ver("desconto") && (
                    <td className="p-1">
                      <Input inputMode="decimal" value={l.discountPct} onChange={(e) => setLine(i, { discountPct: e.target.value })} className="text-right" aria-label="Desconto" />
                    </td>
                  )}
                  {ver("conta") && (
                    <td className="p-1">
                      <Select value={l.accountId} onChange={(e) => pickAccount(i, e.target.value)} disabled={ehLinhaDeCredito(l, tecnicas)} aria-label="Conta contábil">
                        {l.accountId && !p.accounts.some((a) => a.id === l.accountId) && <option value={l.accountId}>(conta do sistema)</option>}
                        {contasDaLinha(p.accounts, l, tecnicas, p.creditoNFe?.conta ?? null).map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} · {a.name}
                          </option>
                        ))}
                      </Select>
                    </td>
                  )}
                  {ver("aliquota") && (
                    <td className="p-1">
                      <Select value={l.taxRateId} onChange={(e) => setLine(i, { taxRateId: e.target.value })} disabled={doc.taxMode === "NONE" || ehLinhaDeCredito(l, tecnicas)} aria-label="Alíquota">
                        <option value="">Sem imposto</option>
                        {aliquotasDaLinha(ratesForType, l, tecnicas).map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.components.reduce((s, c) => s + c.rate, 0).toLocaleString("pt-BR")}%)
                          </option>
                        ))}
                      </Select>
                    </td>
                  )}
                  {ver("imposto") && <td className="num px-3 pt-2.5 text-slate-600">{formatBRL(totals.lines[i]?.taxAmount ?? 0)}</td>}
                  {ver("projeto") && (
                    <td className="p-1">
                      <Select value={l.projectId} onChange={(e) => setLine(i, { projectId: e.target.value })} aria-label="Projeto">
                        <option value="">—</option>
                        {p.projects.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </Select>
                    </td>
                  )}
                  {p.tracking.filter(rastreioVisivel).map((c) => {
                    const campo = c.position === 1 ? "tracking1Id" : "tracking2Id";
                    const atual = l[campo];
                    return (
                      <td key={c.id} className="p-1">
                        <Select value={atual} onChange={(e) => setLine(i, { [campo]: e.target.value })} aria-label={c.name}>
                          <option value="">—</option>
                          {atual && !c.options.some((o) => o.id === atual) && <option value={atual}>(opção arquivada)</option>}
                          {c.options.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </Select>
                      </td>
                    );
                  })}
                  {p.type === "BILL" && (
                    <td className="p-1">
                      <div className="flex items-center gap-1">
                        <input type="checkbox" checked={!!l.billable} onChange={(e) => setLine(i, { billable: e.target.checked })} aria-label="Faturável ao cliente" className="size-3.5 accent-brand-700" />
                        <Select value={l.billableContactId ?? ""} onChange={(e) => setLine(i, { billableContactId: e.target.value, billable: l.billable || !!e.target.value })} aria-label="Cliente do repasse" disabled={!l.billable}>
                          <option value="">{l.projectId ? "Cliente do projeto" : "—"}</option>
                          {(p.clientes ?? []).map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </td>
                  )}
                  <td className="num px-3 pt-2.5 font-medium">{formatBRL(totals.lines[i]?.lineAmount ?? 0)}</td>
                  <td className="pt-1.5">
                    <button
                      type="button"
                      hidden={ehLinhaDeCredito(l, tecnicas)}
                      title={ehLinhaDeCredito(l, tecnicas) ? "Linha de crédito da NF-e: travada" : undefined}
                      onClick={() => setDoc((d) => ({ ...d, lines: d.lines.length > 1 ? d.lines.filter((_, j) => j !== i) : [newLine()] }))}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label="Remover linha"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t bg-slate-50/50 p-2">
            <DM.Root modal={false}>
              <DM.Trigger asChild>
                <Button type="button" variant="outline" size="sm">
                  <Plus /> Adicionar linha <ChevronDown className="!size-3.5 opacity-70" />
                </Button>
              </DM.Trigger>
              <DM.Portal>
                <DM.Content align="start" sideOffset={4} className="z-50 min-w-[140px] rounded-md border bg-white p-1 shadow-lg">
                  {[1, 5, 10, 20].map((n) => (
                    <DM.Item
                      key={n}
                      onSelect={() => setDoc((d) => ({ ...d, lines: addLines(d.lines, n, newLine) }))}
                      className="cursor-pointer rounded px-2 py-1.5 text-[13px] text-slate-700 outline-none hover:bg-slate-100 focus:bg-slate-100"
                    >
                      {n === 1 ? "1 linha" : `${n} linhas`}
                    </DM.Item>
                  ))}
                </DM.Content>
              </DM.Portal>
            </DM.Root>
            <DM.Root modal={false}>
              <DM.Trigger asChild>
                <Button type="button" variant="ghost" size="sm" className="ml-2">
                  <Columns3 /> Colunas <ChevronDown className="!size-3.5 opacity-70" />
                </Button>
              </DM.Trigger>
              <DM.Portal>
                <DM.Content align="start" sideOffset={4} className="z-50 min-w-[190px] rounded-md border bg-white p-1 shadow-lg">
                  {COLUNAS_EDITOR.filter((c) => !c.chave.startsWith("rastreio") || p.tracking.some((t) => `rastreio${t.position}` === c.chave)).map((c) => {
                    const nome = c.chave.startsWith("rastreio") ? (p.tracking.find((t) => `rastreio${t.position}` === c.chave)?.name ?? c.rotulo) : c.rotulo;
                    return (
                      <DM.CheckboxItem
                        key={c.chave}
                        checked={ver(c.chave)}
                        disabled={c.fixa}
                        onSelect={(e) => {
                          e.preventDefault();
                          if (!c.fixa) alternarColuna(c.chave);
                        }}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] text-slate-700 outline-none hover:bg-slate-100 focus:bg-slate-100 data-[disabled]:cursor-default data-[disabled]:text-slate-400"
                      >
                        <span className="flex size-4 items-center justify-center">{ver(c.chave) && <Check className="size-3.5" />}</span>
                        {nome}
                        {c.fixa && <span className="ml-auto text-[11px]">fixa</span>}
                      </DM.CheckboxItem>
                    );
                  })}
                </DM.Content>
              </DM.Portal>
            </DM.Root>
            {p.type === "BILL" && p.modo !== "aprovada" && (
              <Button type="button" variant="ghost" size="sm" className="ml-2" onClick={trazerUltimos} disabled={trazendo}>
                {trazendo && <Loader2 className="animate-spin" />}
                Trazer últimos itens deste fornecedor
              </Button>
            )}
            {avisoUltimos && <span className="ml-2 text-[12px] text-amber-700">{avisoUltimos}</span>}
            <span className="ml-3 text-[12px] text-slate-500">Linhas vazias são descartadas ao salvar. Coluna escondida mantém o valor padrão.</span>
          </div>
        </div>

        <div className="mt-4 grid gap-6 md:grid-cols-[1fr_380px]">
          <label>
            <span className="field-label">Observações e condições</span>
            <Textarea value={doc.terms} onChange={(e) => set("terms", e.target.value)} rows={3} maxLength={LIMITES.observacao} placeholder="Aparecem no documento enviado ao contato." />
          </label>
          <div className="text-[13px]">
            <div className="flex justify-between py-1">
              <span className="text-slate-600">Subtotal</span>
              <span className="tabular-nums">{formatBRL(totals.subtotal)}</span>
            </div>
            {totals.taxes.map((t) => (
              <div key={t.name + t.rate} className="flex justify-between py-0.5 pl-3 text-[12.5px] text-slate-500">
                <span>
                  {doc.taxMode === "INCLUSIVE" ? "Inclui" : "Mais"} {t.name} {t.rate.toLocaleString("pt-BR")}%
                </span>
                <span className="tabular-nums">{formatBRL(t.amount)}</span>
              </div>
            ))}
            {doc.taxMode === "EXCLUSIVE" && totals.taxTotal > 0 && (
              <div className="flex justify-between py-1">
                <span className="text-slate-600">Total de impostos</span>
                <span className="tabular-nums">{formatBRL(totals.taxTotal)}</span>
              </div>
            )}
            <div className="mt-2 flex justify-between border-y-[3px] border-double border-slate-300 py-2 text-lg font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatBRL(totals.total)}</span>
            </div>
          </div>
        </div>
      </div>

      {state?.avisos?.length ? (
        <div role="alertdialog" aria-label="Avisos antes de salvar" className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
          <p className="font-semibold">Confira antes de salvar</p>
          <ul className="mt-1 list-disc pl-5">
            {state.avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <Button
            type="submit"
            name="intent"
            value={ultimoIntent.current}
            data-confirmar="1"
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => {
              if (confirmarAvisos.current) confirmarAvisos.current.value = "1";
            }}
          >
            Salvar mesmo assim
          </Button>
        </div>
      ) : (
        <FormMessage state={state} />
      )}
      <div className="sticky bottom-0 z-10 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t bg-white/95 px-3 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <Link href={p.cancelHref} className="mr-auto text-[13px] text-slate-600 hover:underline">
          Cancelar
        </Link>
        {doc.id && (
          <Button asChild variant="ghost">
            <a href={`/api/documentos/${doc.id}/pdf`} target="_blank" rel="noreferrer">
              <Eye /> Pré-visualizar PDF
            </a>
          </Button>
        )}
        {p.modo === "aprovada" ? (
          <IntentButton intent="approved_edit" enviando={pending && intentEnviada === "approved_edit"} variant="default">
            Salvar alterações
          </IntentButton>
        ) : (
          <>
        <IntentButton intent="draft" enviando={pending && intentEnviada === "draft"}>Salvar rascunho</IntentButton>
        {p.type === "QUOTE" ? (
          <IntentButton intent="send" enviando={pending && intentEnviada === "send"} variant="default">
            Salvar e marcar como enviado
          </IntentButton>
        ) : (
          <>
            <IntentButton intent="submit" enviando={pending && intentEnviada === "submit"}>Enviar para aprovação</IntentButton>
            <IntentButton intent="approve" enviando={pending && intentEnviada === "approve"} variant={p.type === "INVOICE" ? "outline" : "default"}>
              Aprovar
            </IntentButton>
            {p.type === "INVOICE" && (
              <IntentButton intent="approve_send" enviando={pending && intentEnviada === "approve_send"} variant="default">
                Aprovar e enviar
              </IntentButton>
            )}
          </>
        )}
        <DM.Root modal={false}>
          <DM.Trigger asChild>
            <Button type="button" variant="outline" aria-label="Mais opções de salvar">
              <ChevronDown />
            </Button>
          </DM.Trigger>
          <DM.Portal>
            <DM.Content align="end" side="top" sideOffset={4} className="z-50 min-w-[200px] rounded-md border bg-white p-1 shadow-lg">
              {[
                { intent: "draft", then: "nova", label: "Salvar e criar outra" },
                ...(p.type === "QUOTE"
                  ? []
                  : [
                      { intent: "approve", then: "nova", label: "Aprovar e criar outra" },
                      { intent: "approve", then: "proxima", label: "Aprovar e ver a próxima" },
                    ]),
              ].map((o) => (
                <DM.Item key={o.label} asChild>
                  <button
                    type="submit"
                    form={FORM_EDITOR}
                    name="intent"
                    value={o.intent}
                    onClick={() => marcarThen(o.then)}
                    className="block w-full rounded px-2 py-1.5 text-left text-[13px] text-slate-700 outline-none hover:bg-slate-100 focus:bg-slate-100"
                  >
                    {o.label}
                  </button>
                </DM.Item>
              ))}
            </DM.Content>
          </DM.Portal>
        </DM.Root>
          </>
        )}
      </div>
      <p className={cn("text-right text-[11.5px] text-slate-500")}>
        {p.modo === "aprovada" ? "Ao salvar, o lançamento antigo é anulado e o novo é gerado no mesmo número." : "Ao aprovar, o lançamento contábil é gerado no razão em partidas dobradas."}
      </p>
    </FormAcao>
  );
}
