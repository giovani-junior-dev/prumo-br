// Layout dos relatórios personalizados [X21]: linhas escondidas, textos, quebras, colunas, agrupamento,
// rodapé, logo e notas. Função pura: roda no servidor (PDF/CSV) e no navegador (prévia ao vivo).
import { z } from "zod";
import type { Cell, Report, ReportRow } from "@/lib/servicos/relatorios";
import { lim } from "@/lib/limites";

const layoutSchema = z.object({
  hiddenRows: z.array(z.string().max(...lim("descricao", "Linha escondida"))).optional(),
  textRows: z.array(z.object({ after: z.string().max(...lim("descricao", "Linha do texto")), text: z.string().max(...lim("observacao", "Texto")) })).optional(),
  breaks: z.array(z.string().max(...lim("descricao", "Quebra"))).optional(),
  columns: z.array(z.object({ from: z.number().int().min(0), title: z.string().max(...lim("nome", "Título da coluna")).optional() })).optional(),
  groupBy: z.string().max(...lim("codigo", "Agrupamento")).optional(),
  footer: z.string().max(...lim("observacao", "Rodapé")).optional(),
  showLogo: z.boolean().optional(),
  notes: z.string().max(...lim("observacao", "Notas")).optional(),
});

export type ReportLayout = z.infer<typeof layoutSchema>;

export const GROUP_LABEL: Record<string, string> = { contato: "Contato", conta: "Conta", mes: "Mês", rastreio: "Rastreio" };

/** Lê o layout salvo (JSON); qualquer coisa inválida vira layout vazio. */
export function parseLayout(raw: string | null | undefined): ReportLayout {
  try {
    const r = layoutSchema.safeParse(JSON.parse(raw ?? "{}"));
    return r.success ? r.data : {};
  } catch {
    return {};
  }
}

const label = (r: ReportRow) => String(r.cells[0] ?? "");

function groupRows(report: Report, field: string): ReportRow[] {
  const lines = report.rows.filter((r) => r.kind === "line" || r.kind === undefined);
  const n = report.columns.length;
  const numeric = report.columns.map((_, i) => lines.some((r) => typeof r.cells[i] === "number"));
  const groups = new Map<string, ReportRow[]>();
  for (const r of lines) {
    const key = r.meta?.[field] || "(sem valor)";
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const sums = (rows: ReportRow[]) => report.columns.map((_, i) => (numeric[i] ? rows.reduce((s, r) => s + (typeof r.cells[i] === "number" ? (r.cells[i] as number) : 0), 0) : ""));
  const out: ReportRow[] = [];
  for (const key of [...groups.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"))) {
    const rows = groups.get(key)!;
    out.push({ cells: [key, ...Array<Cell>(n - 1).fill(null)], kind: "section" });
    out.push(...rows);
    out.push({ cells: [`Total ${key}`, ...sums(rows).slice(1)], kind: "total" });
  }
  out.push({ cells: ["Total geral", ...sums(lines).slice(1)], kind: "grand" });
  return out;
}

export function aplicarLayout(report: Report, layout: ReportLayout): Report {
  let rows = report.rows;
  if (layout.hiddenRows?.length) rows = rows.filter((r) => !layout.hiddenRows!.includes(label(r)));
  let out: Report = { ...report, rows };
  if (layout.groupBy && report.groupable?.includes(layout.groupBy)) out = { ...out, rows: groupRows(out, layout.groupBy) };

  if (layout.textRows?.length || layout.breaks?.length) {
    const n = out.columns.length;
    const texts = layout.textRows ?? [];
    const text = (t: string): ReportRow => ({ cells: [t], kind: "text" });
    const next: ReportRow[] = texts.filter((t) => !t.after).map((t) => text(t.text));
    for (const r of out.rows) {
      next.push(r);
      for (const t of texts) if (t.after && t.after === label(r)) next.push(text(t.text));
      if (layout.breaks?.includes(label(r))) next.push({ cells: ["", ...Array<Cell>(n - 1).fill(null)], kind: "blank" });
    }
    out = { ...out, rows: next };
  }

  if (layout.columns?.length) {
    const cols = layout.columns.filter((c) => c.from < out.columns.length);
    out = {
      ...out,
      columns: cols.map((c) => c.title || out.columns[c.from]),
      rows: out.rows.map((r) => (r.kind === "text" ? r : { ...r, cells: cols.map((c) => r.cells[c.from] ?? null) })),
    };
  }

  if (layout.footer) out = { ...out, footer: layout.footer };
  if (layout.showLogo) out = { ...out, logo: true };
  if (layout.notes) out = { ...out, note: layout.notes };
  return out;
}
