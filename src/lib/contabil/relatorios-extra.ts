// Cálculos puros dos relatórios da spec 11. Valores em centavos; saldos com sinal débito − crédito.
import { dateOnly } from "./datas";
import type { LedgerRow } from "./relatorios";
import { isDebitNature } from "./razao";
import { allocate } from "./regime-caixa";
import type { ReportRow } from "@/lib/servicos/relatorios";

export interface PeriodBalance {
  accountId: string;
  code: string;
  name: string;
  type: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

/** Balancete por período: saldo inicial (antes de `from`), débitos e créditos no período e saldo final. */
export function trialBalancePeriod(rows: LedgerRow[], from: Date, to: Date): { rows: PeriodBalance[]; totals: Omit<PeriodBalance, "accountId" | "code" | "name" | "type"> } {
  const map = new Map<string, PeriodBalance>();
  for (const r of rows) {
    if (r.date > to) continue;
    const cur = map.get(r.accountId) ?? { accountId: r.accountId, code: r.code, name: r.name, type: r.type, opening: 0, debit: 0, credit: 0, closing: 0 };
    if (r.date < from) cur.opening += r.debit - r.credit;
    else {
      cur.debit += r.debit;
      cur.credit += r.credit;
    }
    cur.closing = cur.opening + cur.debit - cur.credit;
    map.set(r.accountId, cur);
  }
  const out = [...map.values()].filter((a) => a.opening || a.debit || a.credit).sort((a, b) => a.code.localeCompare(b.code));
  const sum = (k: "opening" | "debit" | "credit" | "closing") => out.reduce((s, r) => s + r[k], 0);
  return { rows: out, totals: { opening: sum("opening"), debit: sum("debit"), credit: sum("credit"), closing: sum("closing") } };
}

/** Saldo no lado natural da conta (ativo e despesa: débito; passivo, PL e receita: crédito). */
const natural = (type: string, debitMinusCredit: number) => (isDebitNature(type) || debitMinusCredit === 0 ? debitMinusCredit : -debitMinusCredit);

export interface GeneralLedgerSummaryRow extends PeriodBalance {
  movement: number;
}

/** Razão geral resumido: por conta, saldo inicial, débitos, créditos, movimento e final no lado natural. */
export function generalLedgerSummary(rows: LedgerRow[], from: Date, to: Date): GeneralLedgerSummaryRow[] {
  return trialBalancePeriod(rows, from, to).rows.map((r) => ({
    ...r,
    opening: natural(r.type, r.opening),
    closing: natural(r.type, r.closing),
    movement: natural(r.type, r.debit - r.credit),
  }));
}

export interface DetailLine extends LedgerRow {
  journalId: string;
  number: string | null;
  narration: string;
  contactName: string;
  /** Nomes das opções de rastreio da linha. */
  tracking?: string;
}

export interface GeneralLedgerAccount {
  accountId: string;
  code: string;
  name: string;
  type: string;
  opening: number;
  lines: (DetailLine & { balance: number })[];
  debit: number;
  credit: number;
  closing: number;
}

/** Razão geral detalhado: contas com movimento no período, lançamento a lançamento, com saldo acumulado. */
export function generalLedgerDetail(rows: DetailLine[], from: Date, to: Date): GeneralLedgerAccount[] {
  const map = new Map<string, GeneralLedgerAccount>();
  const sorted = [...rows].filter((r) => r.date <= to).sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const r of sorted) {
    const acc = map.get(r.accountId) ?? { accountId: r.accountId, code: r.code, name: r.name, type: r.type, opening: 0, lines: [], debit: 0, credit: 0, closing: 0 };
    const delta = natural(r.type, r.debit - r.credit);
    if (r.date < from) acc.opening += delta;
    else {
      acc.debit += r.debit;
      acc.credit += r.credit;
      acc.lines.push({ ...r, balance: (acc.lines.at(-1)?.balance ?? acc.opening) + delta });
    }
    acc.closing = acc.opening + natural(acc.type, acc.debit - acc.credit);
    map.set(r.accountId, acc);
  }
  return [...map.values()].filter((a) => a.lines.length).sort((a, b) => a.code.localeCompare(b.code));
}

export const SOURCE_LABEL: Record<string, string> = {
  MANUAL: "Lançamento manual",
  INVOICE: "Fatura",
  CREDIT_NOTE: "Nota de crédito",
  BILL: "Conta a pagar",
  PAYMENT: "Pagamento",
  BANK: "Banco",
  TRANSFER: "Transferência",
  EXPENSE: "Despesa",
  EXPENSE_PAYMENT: "Reembolso de despesa",
  ALLOCATION: "Crédito aplicado",
};
export const JOURNAL_STATUS_LABEL: Record<string, string> = { POSTED: "Efetivado", DRAFT: "Rascunho", VOIDED: "Anulado" };

export interface JournalForReport {
  id: string;
  number: string | null;
  date: Date;
  narration: string;
  sourceType: string;
  status: string;
  lines: { code: string; name: string; description: string; debit: number; credit: number }[];
}

/** Relatório de lançamentos: um bloco por lançamento (ordenado por número), com as linhas e o total. */
export function journalReportRows(journals: JournalForReport[]): ReportRow[] {
  const sorted = [...journals].sort((a, b) => {
    if (a.number && b.number) return a.number.localeCompare(b.number, "pt-BR", { numeric: true });
    if (a.number || b.number) return a.number ? -1 : 1;
    return a.date.getTime() - b.date.getTime();
  });
  const out: ReportRow[] = [];
  let debit = 0;
  let credit = 0;
  for (const j of sorted) {
    const d = j.lines.reduce((s, l) => s + l.debit, 0);
    const c = j.lines.reduce((s, l) => s + l.credit, 0);
    out.push({ cells: [`${j.number ?? "Sem número"} · ${j.narration}`, SOURCE_LABEL[j.sourceType] ?? j.sourceType, JOURNAL_STATUS_LABEL[j.status] ?? j.status, null, null], kind: "section" });
    for (const l of j.lines) out.push({ cells: [`${l.code} ${l.name}${l.description ? ` — ${l.description}` : ""}`, "", "", l.debit || null, l.credit || null], kind: "line" });
    out.push({ cells: [`Total ${j.number ?? "sem número"}`, "", "", d, c], kind: "total" });
    debit += d;
    credit += c;
  }
  out.push({ cells: [`Total geral (${sorted.length} lançamentos)`, "", "", debit, credit], kind: "grand" });
  return out;
}

export type ExceptionRule = "BANCO_MANUAL" | "CONTROLE_SEM_CONTATO" | "VALOR_REDONDO" | "FIM_DE_SEMANA" | "DATA_FUTURA" | "PERIODO_BLOQUEADO";

export const EXCEPTION_LABEL: Record<ExceptionRule, string> = {
  BANCO_MANUAL: "Lançamento manual em conta bancária",
  CONTROLE_SEM_CONTATO: "Conta de controle movida sem contato",
  VALOR_REDONDO: "Valor redondo acima do limite",
  FIM_DE_SEMANA: "Data em fim de semana",
  DATA_FUTURA: "Data futura",
  PERIODO_BLOQUEADO: "Lançado em período bloqueado (só administrador pode)",
};

export interface ExceptionJournal {
  id: string;
  number: string | null;
  date: Date;
  createdAt: Date;
  sourceType: string;
  narration: string;
  lines: { accountType: string; systemKey: string | null; debit: number; credit: number; contactId: string | null }[];
}

export interface ExceptionHit {
  journalId: string;
  number: string | null;
  date: Date;
  narration: string;
  amount: number;
  rule: ExceptionRule;
}

const CONTROL_KEYS = ["AR", "AP"];
/** Dia do calendário (aaaa-mm-dd) de uma data guardada ao meio-dia UTC. */
const diaUTC = (d: Date) => d.toISOString().slice(0, 10);
const ROUND_STEP = 10000; // múltiplo de R$ 100,00

/**
 * Exceções do razão. `lockDate` vem de Company.lockDate (spec 02): lançamento com data até o bloqueio
 * criado depois dele só pode ter sido feito por administrador. R14: "depois" é a partir do dia seguinte ao
 * bloqueio no fuso da empresa (o lançamento às 22h do próprio dia não conta).
 */
export function findExceptions(journals: ExceptionJournal[], opts: { today: Date; roundLimit: number; lockDate: Date | null }): ExceptionHit[] {
  const out: ExceptionHit[] = [];
  for (const j of journals) {
    const amount = j.lines.reduce((s, l) => s + l.debit, 0);
    const hit = (rule: ExceptionRule) => out.push({ journalId: j.id, number: j.number, date: j.date, narration: j.narration, amount, rule });
    if (j.sourceType === "MANUAL" && j.lines.some((l) => l.accountType === "BANK")) hit("BANCO_MANUAL");
    if (j.lines.some((l) => l.systemKey && CONTROL_KEYS.includes(l.systemKey) && !l.contactId)) hit("CONTROLE_SEM_CONTATO");
    if (amount >= opts.roundLimit && amount % ROUND_STEP === 0) hit("VALOR_REDONDO");
    const dow = j.date.getUTCDay();
    if (dow === 0 || dow === 6) hit("FIM_DE_SEMANA");
    if (j.date > opts.today) hit("DATA_FUTURA");
    if (opts.lockDate && j.date <= opts.lockDate && diaUTC(dateOnly(j.createdAt)) > diaUTC(opts.lockDate)) hit("PERIODO_BLOQUEADO");
  }
  return out;
}

// ---------- Demonstrações [R13] ----------

export interface CashLine {
  accountId: string;
  code: string;
  name: string;
  type: string;
  systemKey: string | null;
  debit: number;
  credit: number;
}
export interface CashJournal {
  lines: CashLine[];
}

/** Efeito no caixa de cada contrapartida: em lançamentos que mexem no banco, crédito na contrapartida = entrada. */
function cashEffects(journals: CashJournal[]): (CashLine & { amount: number })[] {
  const out: (CashLine & { amount: number })[] = [];
  for (const j of journals) {
    if (!j.lines.some((l) => l.type === "BANK")) continue;
    for (const l of j.lines) if (l.type !== "BANK" && l.credit !== l.debit) out.push({ ...l, amount: l.credit - l.debit });
  }
  return out;
}

type CashCategory = { section: "op" | "inv" | "fin"; label: string };

function classify(l: CashLine): CashCategory {
  if (l.systemKey === "AR") return { section: "op", label: "Recebimentos de clientes" };
  if (l.systemKey === "AP") return { section: "op", label: "Pagamentos a fornecedores" };
  if (l.systemKey === "TAX_PAYABLE" || l.systemKey === "TAX_RECOVERABLE") return { section: "op", label: "Impostos" };
  if (l.type === "REVENUE" || l.type === "OTHER_INCOME") return { section: "op", label: "Outros recebimentos" };
  if (l.type === "EXPENSE" || l.type === "DIRECT_COST" || l.systemKey === "EXPENSE_CLAIMS") return { section: "op", label: "Despesas pagas" };
  if (l.type === "FIXED_ASSET") return { section: "inv", label: "Compra e venda de imobilizado" };
  if (l.type === "LONG_TERM_LIABILITY") return { section: "fin", label: "Empréstimos e financiamentos" };
  if (l.type === "EQUITY") return { section: "fin", label: "Sócios (aportes e retiradas)" };
  return { section: "op", label: "Outros operacionais" };
}

const CASH_SECTIONS = [
  { key: "op", label: "Atividades operacionais", items: ["Recebimentos de clientes", "Outros recebimentos", "Pagamentos a fornecedores", "Despesas pagas", "Impostos", "Outros operacionais"] },
  { key: "inv", label: "Atividades de investimento", items: ["Compra e venda de imobilizado"] },
  { key: "fin", label: "Atividades de financiamento", items: ["Empréstimos e financiamentos", "Sócios (aportes e retiradas)"] },
] as const;

/** Demonstração do fluxo de caixa pelo método direto. Transferências entre bancos não entram. */
export function cashflowDirect(journals: CashJournal[], openingCash: number) {
  const totals = new Map<string, number>();
  for (const e of cashEffects(journals)) {
    const c = classify(e);
    totals.set(c.label, (totals.get(c.label) ?? 0) + e.amount);
  }
  const sections = CASH_SECTIONS.map((s) => {
    const items = s.items.map((label) => ({ label, amount: totals.get(label) ?? 0 }));
    return { key: s.key, label: s.label, items, total: items.reduce((t, i) => t + i.amount, 0) };
  });
  const netChange = sections.reduce((t, s) => t + s.total, 0);
  return { sections, netChange, opening: openingCash, closing: openingCash + netChange };
}

/** Resumo de caixa: entradas e saídas por conta de contrapartida no período. */
export function cashSummary(journals: CashJournal[]) {
  const map = new Map<string, { accountId: string; code: string; name: string; inflow: number; outflow: number }>();
  for (const e of cashEffects(journals)) {
    const cur = map.get(e.accountId) ?? { accountId: e.accountId, code: e.code, name: e.name, inflow: 0, outflow: 0 };
    if (e.amount > 0) cur.inflow += e.amount;
    else cur.outflow -= e.amount;
    map.set(e.accountId, cur);
  }
  const rows = [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  return { rows, totalIn: rows.reduce((s, r) => s + r.inflow, 0), totalOut: rows.reduce((s, r) => s + r.outflow, 0) };
}

/** Lucro (receitas − custos − despesas) das linhas. */
export function profitOf(rows: LedgerRow[]): number {
  return rows.reduce((s, r) => {
    if (r.type === "REVENUE" || r.type === "OTHER_INCOME") return s + r.credit - r.debit;
    if (r.type === "DIRECT_COST" || r.type === "EXPENSE") return s - (r.debit - r.credit);
    return s;
  }, 0);
}

export interface EquityChangeRow {
  code: string;
  name: string;
  opening: number;
  movements: number;
  result: number;
  closing: number;
}

/** Mutações do patrimônio líquido: contas de PL e resultados acumulados, do saldo inicial ao final. */
export function equityChanges(rows: LedgerRow[], from: Date, to: Date) {
  const upTo = rows.filter((r) => r.date <= to);
  const map = new Map<string, EquityChangeRow>();
  for (const r of upTo) {
    if (r.type !== "EQUITY") continue;
    const cur = map.get(r.accountId) ?? { code: r.code, name: r.name, opening: 0, movements: 0, result: 0, closing: 0 };
    if (r.date < from) cur.opening += r.credit - r.debit;
    else cur.movements += r.credit - r.debit;
    cur.closing = cur.opening + cur.movements;
    map.set(r.accountId, cur);
  }
  const accounts = [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  const ro = profitOf(upTo.filter((r) => r.date < from));
  const rr = profitOf(upTo.filter((r) => r.date >= from));
  const result: EquityChangeRow = { code: "", name: "Resultados do exercício e acumulados", opening: ro, movements: 0, result: rr, closing: ro + rr };
  const all = [...accounts, result];
  const sum = (k: "opening" | "movements" | "result" | "closing") => all.reduce((s, r) => s + r[k], 0);
  return { rows: accounts, result, total: { opening: sum("opening"), movements: sum("movements"), result: sum("result"), closing: sum("closing") } };
}

export interface ExecutiveMetric {
  key: "caixa" | "receber" | "pagar" | "receita" | "despesa" | "lucro" | "margem";
  label: string;
  current: number | null;
  previous: number | null;
  /** Variação percentual sobre o período anterior. */
  change: number | null;
  kind: "money" | "pct";
}

/** Resumo executivo: posição no fim de cada período e resultado do período, com variação. */
export function executiveSummary(rows: LedgerRow[], cur: { from: Date; to: Date }, prev: { from: Date; to: Date }, controls: { receivable: string; payable: string }): ExecutiveMetric[] {
  const calc = (p: { from: Date; to: Date }) => {
    const upTo = rows.filter((r) => r.date <= p.to);
    const inP = upTo.filter((r) => r.date >= p.from);
    const bal = (pred: (r: LedgerRow) => boolean, sign: number) => upTo.filter(pred).reduce((s, r) => s + sign * (r.debit - r.credit), 0);
    const receita = inP.filter((r) => r.type === "REVENUE" || r.type === "OTHER_INCOME").reduce((s, r) => s + r.credit - r.debit, 0);
    const despesa = inP.filter((r) => r.type === "EXPENSE" || r.type === "DIRECT_COST").reduce((s, r) => s + r.debit - r.credit, 0);
    return {
      caixa: bal((r) => r.type === "BANK", 1),
      receber: bal((r) => r.accountId === controls.receivable, 1),
      pagar: bal((r) => r.accountId === controls.payable, -1),
      receita,
      despesa,
      lucro: receita - despesa,
      margem: receita ? ((receita - despesa) / receita) * 100 : null,
    };
  };
  const a = calc(cur);
  const b = calc(prev);
  const LABELS: [ExecutiveMetric["key"], string, ExecutiveMetric["kind"]][] = [
    ["caixa", "Caixa (saldo bancário)", "money"],
    ["receber", "Contas a receber", "money"],
    ["pagar", "Contas a pagar", "money"],
    ["receita", "Receita", "money"],
    ["despesa", "Custos e despesas", "money"],
    ["lucro", "Lucro líquido", "money"],
    ["margem", "Margem líquida", "pct"],
  ];
  return LABELS.map(([key, label, kind]) => {
    const c = a[key];
    const p = b[key];
    const change = c !== null && p ? ((c - p) / Math.abs(p)) * 100 : null;
    return { key, label, current: c, previous: p, change, kind };
  });
}

// ---------- Impostos [R12] ----------

export interface TaxLine {
  /** SALES: conta de impostos a recolher (crédito − débito); PURCHASES: impostos a recuperar (débito − crédito). */
  side: "SALES" | "PURCHASES";
  taxRateId: string | null;
  debit: number;
  credit: number;
}
export interface TaxRateInfo {
  id: string;
  name: string;
  components: { name: string; rate: number }[];
}
export interface TaxComponentRow {
  name: string;
  sales: number;
  purchases: number;
  balance: number;
}

/** "ICMS a recuperar" e "ICMS" são o mesmo componente: vendas menos créditos de compras. */
const componentKey = (name: string) => name.replace(/\s+a recuperar$/i, "").trim();

/**
 * Impostos por componente: o valor de cada alíquota é dividido pelos componentes na proporção das taxas.
 * Conciliação: linhas sem alíquota (recolhimento, ajuste manual) só entram no movimento do razão.
 */
export function taxReport(lines: TaxLine[], rates: TaxRateInfo[]) {
  const byId = new Map(rates.map((r) => [r.id, r]));
  const map = new Map<string, TaxComponentRow>();
  let reportTotal = 0;
  let ledgerTotal = 0;
  for (const l of lines) {
    const amount = l.side === "SALES" ? l.credit - l.debit : l.debit - l.credit;
    const signed = l.side === "SALES" ? amount : -amount;
    ledgerTotal += signed;
    const rate = l.taxRateId ? byId.get(l.taxRateId) : undefined;
    if (!rate) continue;
    reportTotal += signed;
    const comps = rate.components.length ? rate.components : [{ name: rate.name, rate: 1 }];
    // spec 13: alíquota de componente único com taxa 0 (crédito da NF-e) leva o valor inteiro para o componente
    const pesos = comps.map((c) => c.rate);
    const parts = allocate(amount, pesos.some((p) => p) ? pesos : pesos.map(() => 1));
    comps.forEach((c, i) => {
      const key = componentKey(c.name);
      const cur = map.get(key) ?? { name: key, sales: 0, purchases: 0, balance: 0 };
      if (l.side === "SALES") cur.sales += parts[i];
      else cur.purchases += parts[i];
      cur.balance = cur.sales - cur.purchases;
      map.set(key, cur);
    });
  }
  const components = [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { components, reportTotal, ledgerTotal, difference: ledgerTotal - reportTotal };
}

// ---------- Ganhos e perdas cambiais [R22] ----------

export interface FxLine {
  documentId: string | null;
  number: string;
  contactName: string;
  currency: string;
  date: Date;
  debit: number;
  credit: number;
}

/** Movimento da conta de variação cambial por documento: crédito = ganho, débito = perda. */
export function fxByDocument(lines: FxLine[]) {
  const map = new Map<string, { label: string; first: Date; gains: number; losses: number; net: number; documentId: string | null }>();
  for (const l of lines) {
    const key = l.documentId ?? "";
    const label = l.documentId ? `${l.number} · ${l.contactName} (${l.currency})` : "Lançamentos sem documento";
    const g = map.get(key) ?? { label, first: l.date, gains: 0, losses: 0, net: 0, documentId: l.documentId };
    g.gains += l.credit;
    g.losses += l.debit;
    g.net = g.gains - g.losses;
    if (l.date < g.first) g.first = l.date;
    map.set(key, g);
  }
  const rows = [...map.values()].sort((a, b) => (a.documentId ? 0 : 1) - (b.documentId ? 0 : 1) || a.first.getTime() - b.first.getTime() || a.label.localeCompare(b.label));
  const sum = (k: "gains" | "losses" | "net") => rows.reduce((s, r) => s + r[k], 0);
  return { rows: rows.map(({ label, gains, losses, net, documentId, first }) => ({ label, gains, losses, net, documentId, first })), totals: { gains: sum("gains"), losses: sum("losses"), net: sum("net") } };
}
