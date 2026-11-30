// Relatórios contábeis da spec 11: balancete por período, razão geral, lançamentos, exceções,
// demonstrações e impostos.
import { prisma } from "@/lib/db";
import { endOfMonth, formatDate, parseDate, startOfYear, today } from "@/lib/contabil/datas";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { fxByDocument, taxReport, cashflowDirect, cashSummary, equityChanges, EXCEPTION_LABEL, executiveSummary, findExceptions, type CashJournal, type ExceptionRule, type ExecutiveMetric, generalLedgerDetail, generalLedgerSummary, JOURNAL_STATUS_LABEL, journalReportRows, SOURCE_LABEL, trialBalancePeriod } from "@/lib/contabil/relatorios-extra";
import { comparisonPeriods, trackingOf, type Basis } from "@/lib/relatorios/parametros";
import { formatPct } from "@/lib/relatorios/tabela";
import { TYPE_LABEL } from "@/lib/rotulos";
import { lerParams } from "./parametros";
import { notaComRegime } from "@/lib/contabil/regime-caixa";
import type { Report, ReportRow } from "@/lib/servicos/relatorios";
import { ledgerRows, systemAccounts } from "../razao";
import { docHref } from "@/lib/servicos/documentos";
import type { ReportDef } from "./registro";

const basisNote = (b: Basis) => (b === "CASH" ? " · regime caixa" : "");
const periodLabel = (from: Date, to: Date) => `${formatDate(from)} a ${formatDate(to)}`;
const razaoHref = (accountId: string, from: Date, to: Date) => `/relatorios/razao?conta=${accountId}&inicio=${from.toISOString().slice(0, 10)}&fim=${to.toISOString().slice(0, 10)}`;

export async function reportBalancetePeriodo(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const tb = trialBalancePeriod(await ledgerRows({ to: rp.to, basis: rp.basis, ...trackingOf(rp) }), rp.from, rp.to);
  const rows: ReportRow[] = tb.rows.map((r) => ({
    cells: [`${r.code} ${r.name}`, TYPE_LABEL[r.type], r.opening, r.debit || null, r.credit || null, r.closing],
    kind: "line",
    href: razaoHref(r.accountId, rp.from, rp.to),
  }));
  rows.push({ cells: ["Total", "", tb.totals.opening, tb.totals.debit, tb.totals.credit, tb.totals.closing], kind: "grand" });
  const ok = tb.totals.debit === tb.totals.credit && tb.totals.opening === 0 && tb.totals.closing === 0;
  return {
    slug: "balancete-periodo",
    title: "Balancete por período",
    subtitle: `${periodLabel(rp.from, rp.to)}${basisNote(rp.basis)} · saldos com sinal (débito positivo, crédito negativo)`,
    columns: ["Conta", "Tipo", "Saldo inicial", "Débitos", "Créditos", "Saldo final"],
    rows,
    note: notaComRegime(ok ? "Débitos e créditos do período conferem; saldos inicial e final somam zero." : "Atenção: o balancete não fecha. Verifique lançamentos.", rp.basis),
  };
}

export async function reportRazaoGeral(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const lines = await prisma.journalLine.findMany({
    where: { journal: { status: "POSTED", date: { lte: rp.to } } },
    select: {
      accountId: true,
      debit: true,
      credit: true,
      account: { select: { code: true, name: true, type: true } },
      contact: { select: { name: true } },
      tracking1Id: true,
      tracking2Id: true,
      journal: { select: { id: true, number: true, date: true, narration: true, createdAt: true } },
    },
    orderBy: [{ journal: { date: "asc" } }, { journal: { createdAt: "asc" } }],
  });
  const optionIds = [...new Set(lines.flatMap((l) => [l.tracking1Id, l.tracking2Id]).filter((x): x is string => !!x))];
  const optionName = new Map((await prisma.trackingOption.findMany({ where: { id: { in: optionIds } } })).map((o) => [o.id, o.name]));
  const trackingByKey = new Map(lines.map((l, i) => [i, [l.tracking1Id, l.tracking2Id].map((id) => (id ? optionName.get(id) : null)).filter(Boolean).join(" · ")]));
  const accounts = generalLedgerDetail(
    lines.map((l, i) => ({
      accountId: l.accountId,
      code: l.account.code,
      name: l.account.name,
      type: l.account.type,
      date: l.journal.date,
      debit: l.debit,
      credit: l.credit,
      journalId: l.journal.id,
      number: l.journal.number,
      narration: l.journal.narration,
      contactName: l.contact?.name ?? "",
      tracking: trackingByKey.get(i) ?? "",
    })),
    rp.from,
    rp.to,
  );
  const rows: ReportRow[] = [];
  for (const a of accounts) {
    rows.push({ cells: [`${a.code} ${a.name}`, "", "", null, null, null], kind: "section", href: razaoHref(a.accountId, rp.from, rp.to) });
    rows.push({ cells: ["Saldo anterior", formatDate(rp.from), "", null, null, a.opening], kind: "line" });
    for (const l of a.lines) rows.push({ cells: [l.narration, formatDate(l.date), l.contactName, l.debit || null, l.credit || null, l.balance], kind: "line", meta: { conta: `${a.code} ${a.name}`, contato: l.contactName, rastreio: l.tracking ?? "" } });
    rows.push({ cells: [`Total ${a.code}`, "", "", a.debit, a.credit, a.closing], kind: "total" });
  }
  const debit = accounts.reduce((s, a) => s + a.debit, 0);
  const credit = accounts.reduce((s, a) => s + a.credit, 0);
  rows.push({ cells: ["Total geral", "", "", debit, credit, null], kind: "grand" });
  return {
    slug: "razao-geral",
    title: "Razão geral detalhado",
    subtitle: `${periodLabel(rp.from, rp.to)} · saldos no lado natural de cada conta`,
    columns: ["Histórico", "Data", "Contato", "Débito", "Crédito", "Saldo"],
    rows,
    groupable: ["conta", "contato", "rastreio"],
  };
}

export async function reportRazaoResumido(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const list = generalLedgerSummary(await ledgerRows({ to: rp.to, basis: rp.basis, ...trackingOf(rp) }), rp.from, rp.to);
  const rows: ReportRow[] = list.map((r) => ({
    cells: [`${r.code} ${r.name}`, TYPE_LABEL[r.type], r.opening, r.debit || null, r.credit || null, r.movement, r.closing],
    kind: "line",
    href: razaoHref(r.accountId, rp.from, rp.to),
  }));
  rows.push({ cells: ["Total", "", null, list.reduce((s, r) => s + r.debit, 0), list.reduce((s, r) => s + r.credit, 0), null, null], kind: "grand" });
  return {
    slug: "razao-resumido",
    title: "Razão geral resumido",
    subtitle: `${periodLabel(rp.from, rp.to)}${basisNote(rp.basis)} · saldos no lado natural de cada conta`,
    columns: ["Conta", "Tipo", "Saldo inicial", "Débitos", "Créditos", "Movimento", "Saldo final"],
    rows,
    note: notaComRegime(undefined, rp.basis),
  };
}

export async function reportLancamentos(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const origem = SOURCE_LABEL[p.origem ?? ""] ? p.origem : undefined;
  const situacao = JOURNAL_STATUS_LABEL[p.situacao ?? ""] ? p.situacao : undefined;
  const journals = await prisma.journal.findMany({
    where: { date: { gte: rp.from, lte: rp.to }, sourceType: origem, status: situacao },
    include: { lines: { include: { account: { select: { code: true, name: true } } } } },
  });
  const filtros = [origem && SOURCE_LABEL[origem], situacao && JOURNAL_STATUS_LABEL[situacao]].filter(Boolean).join(" · ");
  return {
    slug: "lancamentos",
    title: "Relatório de lançamentos",
    subtitle: `${periodLabel(rp.from, rp.to)}${filtros ? ` · ${filtros}` : ""}`,
    columns: ["Lançamento / conta", "Origem", "Situação", "Débito", "Crédito"],
    rows: journalReportRows(
      journals.map((j) => ({
        id: j.id,
        number: j.number,
        date: j.date,
        narration: `${formatDate(j.date)} · ${j.narration}`,
        sourceType: j.sourceType,
        status: j.status,
        lines: j.lines.map((l) => ({ code: l.account.code, name: l.account.name, description: l.description, debit: l.debit, credit: l.credit })),
      })),
    ),
  };
}

export async function reportExcecoes(p: Record<string, string>): Promise<Report> {
  const hoje = today();
  const from = parseDate(p.inicio) ?? startOfYear(hoje);
  const to = parseDate(p.fim) ?? endOfMonth(new Date(Date.UTC(hoje.getUTCFullYear(), 11, 1, 12)));
  const roundLimit = parseBRL(p.limite) ?? 500000;
  const journals = await prisma.journal.findMany({
    where: { status: "POSTED", date: { gte: from, lte: to } },
    include: { lines: { include: { account: { select: { type: true, systemKey: true } } } } },
    orderBy: { date: "asc" },
  });
  // Até a data de bloqueio só ADMIN lança (spec 02): o que foi criado depois dela com data anterior é exceção.
  const lockDate = (await prisma.company.findFirst({ select: { lockDate: true } }))?.lockDate ?? null;
  const hits = findExceptions(
    journals.map((j) => ({
      id: j.id,
      number: j.number,
      date: j.date,
      createdAt: j.createdAt,
      sourceType: j.sourceType,
      narration: j.narration,
      lines: j.lines.map((l) => ({ accountType: l.account.type, systemKey: l.account.systemKey, debit: l.debit, credit: l.credit, contactId: l.contactId })),
    })),
    { today: hoje, roundLimit, lockDate },
  );
  const manual = new Set(journals.filter((j) => j.sourceType === "MANUAL").map((j) => j.id));
  const rows: ReportRow[] = [];
  for (const rule of Object.keys(EXCEPTION_LABEL) as ExceptionRule[]) {
    const list = hits.filter((h) => h.rule === rule);
    rows.push({ cells: [`${EXCEPTION_LABEL[rule]} (${list.length})`, "", "", null], kind: "section" });
    for (const h of list) rows.push({ cells: [h.narration, formatDate(h.date), h.number ?? "", h.amount], kind: "line", href: manual.has(h.journalId) ? `/contabilidade/lancamentos/${h.journalId}` : undefined });
    if (!list.length) rows.push({ cells: ["Nenhum lançamento nesta regra.", "", "", null], kind: "line" });
  }
  rows.push({ cells: [`Total de exceções: ${hits.length}`, "", "", null], kind: "grand" });
  return {
    slug: "excecoes",
    title: "Exceções do razão",
    subtitle: `${periodLabel(from, to)} · valores redondos a partir de ${(roundLimit / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`,
    columns: ["Lançamento", "Data", "Número", "Valor"],
    rows,
    note: lockDate ? `Data de bloqueio: ${formatDate(lockDate)}.` : "Sem data de bloqueio na empresa: a regra de período bloqueado não se aplica.",
  };
}

async function cashJournals(from: Date, to: Date): Promise<CashJournal[]> {
  const journals = await prisma.journal.findMany({
    where: { status: "POSTED", date: { gte: from, lte: to }, lines: { some: { account: { type: "BANK" } } } },
    include: { lines: { include: { account: { select: { code: true, name: true, type: true, systemKey: true } } } } },
  });
  return journals.map((j) => ({
    lines: j.lines.map((l) => ({ accountId: l.accountId, code: l.account.code, name: l.account.name, type: l.account.type, systemKey: l.account.systemKey, debit: l.debit, credit: l.credit })),
  }));
}

async function cashBefore(from: Date): Promise<number> {
  const s = await prisma.journalLine.aggregate({ where: { account: { type: "BANK" }, journal: { status: "POSTED", date: { lt: from } } }, _sum: { debit: true, credit: true } });
  return (s._sum.debit ?? 0) - (s._sum.credit ?? 0);
}

export async function reportFluxoDireto(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const d = cashflowDirect(await cashJournals(rp.from, rp.to), await cashBefore(rp.from));
  const rows: ReportRow[] = [];
  for (const s of d.sections) {
    rows.push({ cells: [s.label, null], kind: "section" });
    for (const i of s.items) rows.push({ cells: [i.label, i.amount], kind: "line" });
    rows.push({ cells: [`Caixa líquido das ${s.label.toLowerCase()}`, s.total], kind: "total" });
  }
  rows.push({ cells: ["Variação líquida do caixa", d.netChange], kind: "grand" });
  rows.push({ cells: ["", null], kind: "blank" });
  rows.push({ cells: ["Caixa no início do período", d.opening], kind: "line" });
  rows.push({ cells: ["Caixa no fim do período", d.closing], kind: "grand" });
  return {
    slug: "fluxo-de-caixa-direto",
    title: "Demonstração do fluxo de caixa (método direto)",
    subtitle: periodLabel(rp.from, rp.to),
    columns: ["Atividade", "Valor"],
    rows,
    note: "Entradas positivas e saídas negativas. Transferências entre contas bancárias não entram.",
  };
}

export async function reportResumoCaixa(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const r = cashSummary(await cashJournals(rp.from, rp.to));
  return {
    slug: "resumo-de-caixa",
    title: "Resumo de caixa",
    subtitle: `${periodLabel(rp.from, rp.to)} · entradas e saídas dos bancos por conta de contrapartida`,
    columns: ["Conta", "Entradas", "Saídas", "Líquido"],
    rows: [
      ...r.rows.map((x) => ({ cells: [`${x.code} ${x.name}`, x.inflow || null, x.outflow || null, x.inflow - x.outflow], kind: "line" as const, href: razaoHref(x.accountId, rp.from, rp.to) })),
      { cells: ["Total", r.totalIn, r.totalOut, r.totalIn - r.totalOut], kind: "grand" },
    ],
  };
}

export async function reportMutacoesPL(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const m = equityChanges(await ledgerRows({ to: rp.to, basis: rp.basis, ...trackingOf(rp) }), rp.from, rp.to);
  const line = (x: { code: string; name: string; opening: number; movements: number; result: number; closing: number }) => [x.code ? `${x.code} ${x.name}` : x.name, x.opening, x.movements, x.result, x.closing];
  return {
    slug: "mutacoes-pl",
    title: "Demonstração das mutações do patrimônio líquido",
    subtitle: `${periodLabel(rp.from, rp.to)}${basisNote(rp.basis)}`,
    columns: ["Componente", "Saldo inicial", "Aportes e retiradas", "Resultado do período", "Saldo final"],
    rows: [...m.rows.map((x) => ({ cells: line(x), kind: "line" as const })), { cells: line(m.result), kind: "line" }, { cells: ["Total do patrimônio líquido", m.total.opening, m.total.movements, m.total.result, m.total.closing], kind: "grand" }],
    note: notaComRegime(undefined, rp.basis),
  };
}

export async function reportResumoExecutivo(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const [cur, prev] = comparisonPeriods(rp.from, rp.to, "previous", 1);
  const acc = await systemAccounts();
  const metrics = executiveSummary(await ledgerRows({ to: rp.to, basis: rp.basis, ...trackingOf(rp) }), cur, prev, acc);
  const fmt = (m: ExecutiveMetric, v: number | null) => (v === null ? "—" : m.kind === "pct" ? formatPct(v) : v);
  return {
    slug: "resumo-executivo",
    title: "Resumo executivo",
    subtitle: `${cur.label} comparado com ${prev.label}${basisNote(rp.basis)}`,
    columns: ["Indicador", "Período", "Período anterior", "Variação"],
    rows: metrics.map((m) => ({ cells: [m.label, fmt(m, m.current), fmt(m, m.previous), m.change === null ? "—" : formatPct(m.change)], kind: "line" as const })),
    note: notaComRegime("Caixa, contas a receber e a pagar são saldos no fim de cada período; receita, despesas e lucro são do período.", rp.basis),
  };
}

export async function reportImpostos(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const acc = await systemAccounts();
  const lines = await prisma.journalLine.findMany({
    where: { accountId: { in: [acc.taxPayable, acc.taxRecoverable] }, journal: { status: "POSTED", date: { gte: rp.from, lte: rp.to } } },
    select: { accountId: true, taxRateId: true, debit: true, credit: true },
  });
  const rates = await prisma.taxRate.findMany({ include: { components: true } });
  const t = taxReport(
    lines.map((l) => ({ side: l.accountId === acc.taxPayable ? ("SALES" as const) : ("PURCHASES" as const), taxRateId: l.taxRateId, debit: l.debit, credit: l.credit })),
    rates.map((r) => ({ id: r.id, name: r.name, components: r.components.map((c) => ({ name: c.name, rate: c.rate })) })),
  );
  const sales = t.components.reduce((s, c) => s + c.sales, 0);
  const purchases = t.components.reduce((s, c) => s + c.purchases, 0);
  return {
    slug: "impostos",
    title: "Relatório de impostos",
    subtitle: `${periodLabel(rp.from, rp.to)} · por componente, a partir das faturas e contas a pagar aprovadas`,
    columns: ["Componente", "Sobre vendas", "A recuperar (compras)", "Saldo a recolher"],
    rows: [
      { cells: ["Por componente", null, null, null], kind: "section" },
      ...t.components.map((c) => ({ cells: [c.name, c.sales, c.purchases, c.balance], kind: "line" as const })),
      { cells: ["Total pelo relatório", sales, purchases, t.reportTotal], kind: "total" },
      { cells: ["", null, null, null], kind: "blank" },
      { cells: ["Conciliação com o razão", null, null, null], kind: "section" },
      { cells: ["Total pelo relatório", null, null, t.reportTotal], kind: "line" },
      { cells: ["Movimento das contas de impostos no razão", null, null, t.ledgerTotal], kind: "line", href: razaoHref(acc.taxPayable, rp.from, rp.to) },
      { cells: [t.difference ? "Diferença a explicar" : "Diferença", null, null, t.difference], kind: "grand" },
    ],
    note: t.difference
      ? "Há diferença: lançamentos nas contas de impostos sem alíquota (recolhimentos, compensações ou ajustes manuais). Confira no razão."
      : "Relatório e razão conferem.",
  };
}

export async function reportCambio(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  const fx = await prisma.account.findUnique({ where: { systemKey: "FX" } });
  const lines = fx
    ? await prisma.journalLine.findMany({
        where: { accountId: fx.id, journal: { status: "POSTED", date: { gte: rp.from, lte: rp.to } } },
        select: { documentId: true, debit: true, credit: true, journal: { select: { date: true } } },
      })
    : [];
  const docs = new Map(
    (await prisma.document.findMany({ where: { id: { in: lines.map((l) => l.documentId).filter((x): x is string => !!x) } }, include: { contact: true } })).map((d) => [d.id, d]),
  );
  const r = fxByDocument(
    lines.map((l) => {
      const d = l.documentId ? docs.get(l.documentId) : undefined;
      return { documentId: d?.id ?? null, number: d?.number ?? "", contactName: d?.contact.name ?? "", currency: d?.currency ?? "", date: l.journal.date, debit: l.debit, credit: l.credit };
    }),
  );
  return {
    slug: "ganhos-perdas-cambiais",
    title: "Ganhos e perdas cambiais",
    subtitle: `${periodLabel(rp.from, rp.to)} · movimento da conta ${fx ? `${fx.code} ${fx.name}` : "de variação cambial"} por documento`,
    columns: ["Documento", "Primeiro movimento", "Ganhos", "Perdas", "Líquido"],
    rows: [
      ...r.rows.map((x) => ({ cells: [x.label, formatDate(x.first), x.gains || null, x.losses || null, x.net], kind: "line" as const, href: x.documentId ? docHref({ id: x.documentId, type: docs.get(x.documentId)!.type }) : undefined })),
      { cells: ["Total", "", r.totals.gains, r.totals.losses, r.totals.net], kind: "grand" },
    ],
    note: "Ganho = crédito na conta de variação cambial (recebido acima da cotação do documento); perda = débito.",
  };
}

const CAT = "Demonstrações contábeis";

export const CONTABEIS: ReportDef[] = [
  {
    slug: "balancete-periodo",
    title: "Balancete por período",
    category: CAT,
    description: "Saldo inicial, débitos, créditos e saldo final de cada conta no período.",
    filters: ["periodo", "regime", "rastreio"],
    build: reportBalancetePeriodo,
  },
  {
    slug: "razao-geral",
    title: "Razão geral detalhado",
    category: "Contabilidade",
    description: "Todas as contas, lançamento a lançamento, com saldo anterior, acumulado e final.",
    filters: ["periodo"],
    build: reportRazaoGeral,
  },
  {
    slug: "razao-resumido",
    title: "Razão geral resumido",
    category: "Contabilidade",
    description: "Por conta: saldo inicial, débitos, créditos, movimento e saldo final no período.",
    filters: ["periodo", "regime", "rastreio"],
    build: reportRazaoResumido,
  },
  {
    slug: "lancamentos",
    title: "Relatório de lançamentos",
    category: "Contabilidade",
    description: "Lançamentos do período por número, com origem, situação e as linhas de débito e crédito.",
    filters: ["periodo", "origem"],
    build: reportLancamentos,
  },
  {
    slug: "excecoes",
    title: "Exceções do razão",
    category: "Contabilidade",
    description: "Lançamentos que merecem conferência: manual em banco, controle sem contato, valores redondos, fim de semana, data futura e período bloqueado.",
    filters: ["periodo", "limite"],
    build: reportExcecoes,
  },
  {
    slug: "fluxo-de-caixa-direto",
    title: "Demonstração do fluxo de caixa",
    category: CAT,
    description: "Método direto: recebimentos, pagamentos, impostos, investimento e financiamento, do caixa inicial ao final.",
    filters: ["periodo"],
    build: reportFluxoDireto,
  },
  {
    slug: "mutacoes-pl",
    title: "Mutações do patrimônio líquido",
    category: CAT,
    description: "Saldo inicial, aportes e retiradas, resultado do período e saldo final de cada componente do PL.",
    filters: ["periodo", "regime", "rastreio"],
    build: reportMutacoesPL,
  },
  {
    slug: "resumo-executivo",
    title: "Resumo executivo",
    category: "Desempenho financeiro",
    description: "Caixa, recebíveis, pagáveis, receita, despesas, lucro e margem comparados com o período anterior.",
    filters: ["periodo", "regime", "rastreio"],
    build: reportResumoExecutivo,
  },
  {
    slug: "resumo-de-caixa",
    title: "Resumo de caixa",
    category: "Desempenho financeiro",
    description: "Entradas e saídas dos bancos no período, por conta de contrapartida.",
    filters: ["periodo"],
    build: reportResumoCaixa,
  },
  {
    slug: "impostos",
    title: "Relatório de impostos",
    category: "Impostos",
    description: "Imposto sobre vendas e a recuperar sobre compras por componente (ISS, PIS, COFINS, ICMS...), com conciliação com o razão.",
    filters: ["periodo"],
    build: reportImpostos,
  },
  {
    slug: "ganhos-perdas-cambiais",
    title: "Ganhos e perdas cambiais",
    category: "Contabilidade",
    description: "Movimento da conta de variação cambial por documento em moeda estrangeira: ganhos, perdas e líquido.",
    filters: ["periodo"],
    build: reportCambio,
  },
];
