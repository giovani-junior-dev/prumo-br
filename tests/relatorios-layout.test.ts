// Spec 11, fase 7: layout dos relatórios personalizados (cálculo puro).
import { describe, expect, it } from "vitest";
import { aplicarLayout, parseLayout } from "@/lib/relatorios/layout";
import type { Report } from "@/lib/servicos/relatorios";

const base: Report = {
  slug: "faturas-resumido",
  title: "Faturas resumido",
  subtitle: "nov/2026",
  columns: ["Contato", "Situação", "Total", "Em aberto"],
  rows: [
    { cells: ["Alfa", "Paga", 100, 0], kind: "line", meta: { contato: "Alfa", conta: "Serviços" } },
    { cells: ["Beta", "Aberta", 300, 300], kind: "line", meta: { contato: "Beta", conta: "Produtos" } },
    { cells: ["Alfa", "Aberta", 50, 50], kind: "line", meta: { contato: "Alfa", conta: "Produtos" } },
    { cells: ["Total", "", 450, 350], kind: "grand" },
  ],
  groupable: ["contato", "conta"],
};

describe("X21: aplicarLayout", () => {
  it("sem layout o relatório não muda", () => {
    expect(aplicarLayout(base, {})).toEqual(base);
  });
  it("esconde linhas pelo texto da primeira coluna", () => {
    const r = aplicarLayout(base, { hiddenRows: ["Beta"] });
    expect(r.rows.map((x) => x.cells[0])).toEqual(["Alfa", "Alfa", "Total"]);
  });
  it("insere linhas de texto e quebras de seção", () => {
    const r = aplicarLayout(base, { textRows: [{ after: "", text: "Valores sem impostos." }, { after: "Beta", text: "Beta renegociou." }], breaks: ["Beta"] });
    expect(r.rows.map((x) => [x.kind, x.cells[0]])).toEqual([
      ["text", "Valores sem impostos."],
      ["line", "Alfa"],
      ["line", "Beta"],
      ["text", "Beta renegociou."],
      ["blank", ""],
      ["line", "Alfa"],
      ["grand", "Total"],
    ]);
  });
  it("escolhe, renomeia e reordena colunas", () => {
    const r = aplicarLayout(base, { columns: [{ from: 0, title: "Cliente" }, { from: 3 }, { from: 2, title: "Faturado" }] });
    expect(r.columns).toEqual(["Cliente", "Em aberto", "Faturado"]);
    expect(r.rows[1].cells).toEqual(["Beta", 300, 300]);
    expect(r.rows[3].cells).toEqual(["Total", 350, 450]);
  });
  it("agrupa por campo permitido com subtotal por grupo e total geral", () => {
    const r = aplicarLayout(base, { groupBy: "contato" });
    expect(r.rows.map((x) => [x.kind, ...x.cells])).toEqual([
      ["section", "Alfa", null, null, null],
      ["line", "Alfa", "Paga", 100, 0],
      ["line", "Alfa", "Aberta", 50, 50],
      ["total", "Total Alfa", "", 150, 50],
      ["section", "Beta", null, null, null],
      ["line", "Beta", "Aberta", 300, 300],
      ["total", "Total Beta", "", 300, 300],
      ["grand", "Total geral", "", 450, 350],
    ]);
  });
  it("ignora agrupamento que o relatório não permite", () => {
    expect(aplicarLayout(base, { groupBy: "mes" }).rows).toEqual(base.rows);
  });
  it("leva rodapé, logo e notas", () => {
    const r = aplicarLayout(base, { footer: "Uso interno", showLogo: true, notes: "Conferido pelo financeiro." });
    expect(r.footer).toBe("Uso interno");
    expect(r.logo).toBe(true);
    expect(r.note).toBe("Conferido pelo financeiro.");
  });
  it("lê o JSON salvo e descarta o que não é layout", () => {
    expect(parseLayout('{"hiddenRows":["A"],"columns":[{"from":1}],"x":1}')).toEqual({ hiddenRows: ["A"], columns: [{ from: 1 }] });
    expect(parseLayout("quebrado")).toEqual({});
    expect(parseLayout('{"columns":[{"from":"a"}]}')).toEqual({});
  });
});

// ---------- X22: próxima data do envio agendado ----------
import { proximaExecucao } from "@/lib/relatorios/agendamento";

describe("X22: próxima data do envio agendado", () => {
  const d = (s: string) => new Date(`${s}T12:00:00Z`);
  it("avança pela frequência até passar de agora, sem acumular envios atrasados", () => {
    expect(proximaExecucao(d("2026-11-14"), "DIARIO", d("2026-11-14"))).toEqual(d("2026-11-15"));
    expect(proximaExecucao(d("2026-11-10"), "SEMANAL", d("2026-11-14"))).toEqual(d("2026-11-17"));
    expect(proximaExecucao(d("2026-01-31"), "MENSAL", d("2026-01-31"))).toEqual(d("2026-02-28"));
    expect(proximaExecucao(d("2026-01-31"), "MENSAL", d("2026-04-15"))).toEqual(d("2026-04-30"));
    expect(proximaExecucao(d("2026-01-15"), "TRIMESTRAL", d("2026-01-15"))).toEqual(d("2026-04-15"));
  });
});
