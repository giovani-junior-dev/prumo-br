// Relatório "Apuração IBS/CBS" (fiscal-reforma): débitos (faturas menos notas de crédito),
// créditos (contas a pagar) e saldo a recolher, para CBS e IBS separados, no período.
import { prisma } from "@/lib/db";
import { formatDate } from "@/lib/contabil/datas";
import { lerParams } from "./parametros";
import { docHref } from "@/lib/servicos/documentos";
import type { Report, ReportRow } from "@/lib/servicos/relatorios";
import type { ReportDef } from "./registro";

const periodLabel = (from: Date, to: Date) => `${formatDate(from)} a ${formatDate(to)}`;

export async function reportApuracaoIbsCbs(p: Record<string, string>): Promise<Report> {
  const rp = await lerParams(p);
  // Só documentos aprovados e não anulados, por emissão, com cálculo da reforma (fora "" e NAO_CALCULADO).
  const docs = await prisma.document.findMany({
    where: {
      type: { in: ["INVOICE", "CREDIT_NOTE", "BILL"] },
      status: { in: ["AUTHORISED", "PAID"] },
      issueDate: { gte: rp.from, lte: rp.to },
      reformaEstado: { notIn: ["", "NAO_CALCULADO"] },
    },
    include: { contact: true },
    orderBy: [{ issueDate: "asc" }, { number: "asc" }],
  });
  const simulado = docs.some((d) => d.reformaEstado === "SIMULADO");
  const marca = simulado ? " (simulado)" : "";
  const rows: ReportRow[] = [];
  const linha = (d: (typeof docs)[number]): ReportRow => ({
    cells: [`${d.number} · ${d.contact.name}`, formatDate(d.issueDate), d.reformaEstado, d.reformaCBS, d.reformaIBS],
    kind: "line",
    href: docHref(d),
    meta: { contato: d.contact.name },
  });
  let debC = 0;
  let debI = 0;
  let credC = 0;
  let credI = 0;
  rows.push({ cells: ["Débitos (faturas e notas de crédito)", "", "", null, null], kind: "section" });
  for (const d of docs) {
    if (d.type === "BILL") continue;
    const sinal = d.type === "CREDIT_NOTE" ? -1 : 1;
    debC += sinal * d.reformaCBS;
    debI += sinal * d.reformaIBS;
    rows.push(linha(d));
  }
  rows.push({ cells: [`Total de débitos${marca}`, "", "", debC, debI], kind: "total" });
  rows.push({ cells: ["", "", "", null, null], kind: "blank" });
  rows.push({ cells: ["Créditos (contas a pagar)", "", "", null, null], kind: "section" });
  for (const d of docs) {
    if (d.type !== "BILL") continue;
    credC += d.reformaCBS;
    credI += d.reformaIBS;
    rows.push(linha(d));
  }
  if (!credC && !credI) rows.push({ cells: ["Nenhuma conta a pagar calculada no período", "", "", 0, 0], kind: "line" });
  rows.push({ cells: [`Total de créditos${marca}`, "", "", credC, credI], kind: "total" });
  rows.push({ cells: [`Saldo a recolher${marca}`, "", "", debC - credC, debI - credI], kind: "grand" });
  return {
    slug: "apuracao-ibs-cbs",
    title: "Apuração IBS/CBS",
    subtitle: `${periodLabel(rp.from, rp.to)} · débitos, créditos e saldo a recolher, pelos documentos com cálculo da reforma`,
    columns: ["Documento", "Emissão", "Situação", "CBS", "IBS"],
    rows,
    groupable: ["contato"],
    note: "Notas de crédito reduzem os débitos. Valores calculados pela calculadora da Receita; simulados seguem a marca na linha de total.",
  };
}

export const APURACAO: ReportDef[] = [
  {
    slug: "apuracao-ibs-cbs",
    title: "Apuração IBS/CBS",
    category: "Impostos",
    description: "Débitos (faturas menos notas de crédito), créditos (contas a pagar) e saldo a recolher de CBS e IBS no período.",
    filters: ["periodo"],
    build: reportApuracaoIbsCbs,
  },
];
