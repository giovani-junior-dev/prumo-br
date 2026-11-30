// Spec 10: lógica pura de projetos (status, faturamento, horas, lucratividade).
import { describe, expect, it } from "vitest";
import { aFaturar, custoDasHoras, diasDaSemana, financeiroProjetos, formatHM, lucratividade, minutosCronometro, montarFatura, parseHoras, planejarCelula, podeMudarStatus, resumoPorPessoa, resumoProjeto, type ProjetoFat } from "@/lib/contabil/projetos";

describe("status do projeto", () => {
  it("rascunho → andamento → encerrado e volta", () => {
    expect(podeMudarStatus("DRAFT", "IN_PROGRESS")).toBe(true);
    expect(podeMudarStatus("IN_PROGRESS", "CLOSED")).toBe(true);
    expect(podeMudarStatus("CLOSED", "IN_PROGRESS")).toBe(true);
    expect(podeMudarStatus("IN_PROGRESS", "DRAFT")).toBe(true);
  });

  it("não pula etapas nem repete o status atual", () => {
    expect(podeMudarStatus("DRAFT", "CLOSED")).toBe(false);
    expect(podeMudarStatus("CLOSED", "DRAFT")).toBe(false);
    expect(podeMudarStatus("IN_PROGRESS", "IN_PROGRESS")).toBe(false);
    expect(podeMudarStatus("DRAFT", "QUALQUER")).toBe(false);
  });
});

const D = (dia: number) => new Date(Date.UTC(2026, 10, dia, 12));

/** Projeto de exemplo: duas tarefas por hora, uma de valor fechado, uma não faturável e duas despesas. */
const projeto = (): ProjetoFat => ({
  name: "Portal",
  fixedPrice: 0,
  fixedBilled: 0,
  tasks: [
    {
      id: "t-dev",
      name: "Desenvolvimento",
      rate: 15_000,
      chargeType: "HOURLY",
      fixedAmount: 0,
      billed: false,
      entries: [
        { id: "a1", date: D(3), minutes: 90, description: "Login", userName: "Ana", invoiced: false },
        { id: "a2", date: D(5), minutes: 60, description: "", userName: "Caio", invoiced: false },
        { id: "a3", date: D(1), minutes: 120, description: "Já cobrado", userName: "Ana", invoiced: true },
      ],
    },
    {
      id: "t-rev",
      name: "Revisão",
      rate: 10_000,
      chargeType: "HOURLY",
      fixedAmount: 0,
      billed: false,
      entries: [{ id: "a4", date: D(10), minutes: 30, description: "Código", userName: "Ana", invoiced: false }],
    },
    { id: "t-setup", name: "Implantação", rate: 0, chargeType: "FIXED", fixedAmount: 200_000, billed: false, entries: [] },
    {
      id: "t-int",
      name: "Reuniões internas",
      rate: 10_000,
      chargeType: "NON_BILLABLE",
      fixedAmount: 0,
      billed: false,
      entries: [{ id: "a5", date: D(4), minutes: 60, description: "", userName: "Ana", invoiced: false }],
    },
  ],
  despesas: [
    { id: "d1", date: D(6), payee: "Hotel Centro", description: "Hospedagem", amount: 30_000 },
    { id: "d2", date: D(7), payee: "Táxi", description: "", amount: 4_500 },
  ],
});

describe("montarFatura", () => {
  it("por tarefa: uma linha por tarefa com horas × valor, tarefa de valor fechado inteira, não faturável fora", () => {
    const f = montarFatura(projeto(), { horas: "TAREFA", despesas: "NENHUMA" });
    expect(f.linhas).toEqual([
      // spec 14 (G2): toda linha de horas sai 1 × valor, com a duração e a taxa na descrição
      { tipo: "HORAS", description: "Desenvolvimento (2h30 × R$ 150,00/h)", quantity: 1, unitPrice: 37_500 },
      { tipo: "HORAS", description: "Revisão (0h30 × R$ 100,00/h)", quantity: 1, unitPrice: 5_000 },
      { tipo: "TAREFA_FIXA", description: "Implantação (valor fechado)", quantity: 1, unitPrice: 200_000 },
    ]);
    expect(f.apontamentos).toEqual(["a1", "a2", "a4"]);
    expect(f.tarefas).toEqual(["t-setup"]);
    expect(f.despesas).toEqual([]);
    expect(f.total).toBe(37_500 + 5_000 + 200_000);
  });

  it("detalhado: uma linha por apontamento, com data, duração, pessoa e descrição", () => {
    const f = montarFatura(projeto(), { horas: "DETALHADO", despesas: "NENHUMA", tarefas: ["t-dev"] });
    expect(f.linhas).toEqual([
      // spec 14 (F1): a duração vai na descrição, como no modo por tarefa
      { tipo: "HORAS", description: "Desenvolvimento — 03/11/2026 — Ana: Login (1h30 × R$ 150,00/h)", quantity: 1, unitPrice: 22_500 },
      { tipo: "HORAS", description: "Desenvolvimento — 05/11/2026 — Caio (1h00 × R$ 150,00/h)", quantity: 1, unitPrice: 15_000 },
    ]);
    expect(f.apontamentos).toEqual(["a1", "a2"]);
    expect(f.tarefas).toEqual([]);
  });

  it("agrupado: uma linha só com tudo o que é faturável", () => {
    const f = montarFatura(projeto(), { horas: "AGRUPADO", despesas: "NENHUMA" });
    expect(f.linhas).toEqual([{ tipo: "HORAS", description: "Serviços — Portal (3h00)", quantity: 1, unitPrice: 37_500 + 5_000 + 200_000 }]);
    expect(f.apontamentos).toEqual(["a1", "a2", "a4"]);
    expect(f.tarefas).toEqual(["t-setup"]);
  });

  it("filtra apontamentos até a data escolhida", () => {
    const f = montarFatura(projeto(), { horas: "TAREFA", despesas: "NENHUMA", tarefas: ["t-dev", "t-rev"], ate: D(4) });
    expect(f.apontamentos).toEqual(["a1"]);
    expect(f.linhas).toEqual([{ tipo: "HORAS", description: "Desenvolvimento (1h30 × R$ 150,00/h)", quantity: 1, unitPrice: 22_500 }]);
  });

  it("despesas separadas: uma linha por despesa escolhida, com a despesa de origem", () => {
    const f = montarFatura(projeto(), { horas: "NENHUM", despesas: "SEPARADAS" });
    expect(f.linhas).toEqual([
      { tipo: "DESPESA", description: "Despesa: Hotel Centro — Hospedagem", quantity: 1, unitPrice: 30_000, origens: ["d1"] },
      { tipo: "DESPESA", description: "Despesa: Táxi", quantity: 1, unitPrice: 4_500, origens: ["d2"] },
    ]);
    expect(f.despesas).toEqual(["d1", "d2"]);
    expect(f.total).toBe(34_500);
  });

  it("despesas agrupadas: uma linha com a soma e todas as origens (spec 13, Z10); só as escolhidas", () => {
    expect(montarFatura(projeto(), { horas: "NENHUM", despesas: "AGRUPADAS" }).linhas).toEqual([{ tipo: "DESPESA", description: "Despesas do projeto (2)", quantity: 1, unitPrice: 34_500, origens: ["d1", "d2"] }]);
    const f = montarFatura(projeto(), { horas: "NENHUM", despesas: "AGRUPADAS", despesasIds: ["d2"] });
    expect(f.linhas).toEqual([{ tipo: "DESPESA", description: "Despesas do projeto (1)", quantity: 1, unitPrice: 4_500, origens: ["d2"] }]);
    expect(f.despesas).toEqual(["d2"]);
  });

  it("valor fechado por percentual e por valor, controlando o que já foi faturado", () => {
    const p = { ...projeto(), fixedPrice: 1_000_000, fixedBilled: 300_000 };
    const pct = montarFatura(p, { horas: "NENHUM", despesas: "NENHUMA", fixo: { tipo: "PERCENTUAL", valor: 40 } });
    expect(pct.linhas).toEqual([{ tipo: "VALOR_FECHADO", description: "Portal — 40% do valor fechado", quantity: 1, unitPrice: 400_000 }]);
    expect(pct.valorFechado).toBe(400_000);
    expect(pct.apontamentos).toEqual([]);

    const val = montarFatura(p, { horas: "NENHUM", despesas: "SEPARADAS", despesasIds: ["d1"], fixo: { tipo: "VALOR", valor: 700_000 } });
    expect(val.linhas[0]).toEqual({ tipo: "VALOR_FECHADO", description: "Portal — parcela do valor fechado", quantity: 1, unitPrice: 700_000 });
    expect(val.total).toBe(730_000);

    expect(() => montarFatura(p, { horas: "NENHUM", despesas: "NENHUMA", fixo: { tipo: "VALOR", valor: 700_001 } })).toThrow(/falta faturar/);
    expect(() => montarFatura(p, { horas: "NENHUM", despesas: "NENHUMA", fixo: { tipo: "PERCENTUAL", valor: 0 } })).toThrow();
  });

  it("sem nada escolhido avisa que não há o que faturar", () => {
    expect(() => montarFatura(projeto(), { horas: "NENHUM", despesas: "NENHUMA" })).toThrow(/a faturar/);
    const vazio: ProjetoFat = { name: "Vazio", fixedPrice: 0, fixedBilled: 0, tasks: [], despesas: [] };
    expect(() => montarFatura(vazio, { horas: "TAREFA", despesas: "SEPARADAS" })).toThrow(/a faturar/);
  });

  it("tarefa de valor fechado já faturada não volta", () => {
    const p = projeto();
    p.tasks[2].billed = true;
    expect(montarFatura(p, { horas: "TAREFA", despesas: "NENHUMA" }).tarefas).toEqual([]);
  });
});

describe("aFaturar", () => {
  it("soma horas por hora não faturadas, tarefas fechadas abertas, despesas e o que falta do valor fechado", () => {
    expect(aFaturar(projeto())).toBe(37_500 + 5_000 + 200_000 + 34_500);
    expect(aFaturar({ ...projeto(), tasks: [], despesas: [], fixedPrice: 1_000_000, fixedBilled: 250_000 })).toBe(750_000);
  });
});

describe("cronômetro: arredondamento para cima", () => {
  const inicio = new Date("2026-11-14T13:00:00Z");
  const depois = (segundos: number) => new Date(inicio.getTime() + segundos * 1000);

  it("passo de 1 minuto: qualquer fração vira o minuto seguinte", () => {
    expect(minutosCronometro(inicio, depois(60), 1)).toBe(1);
    expect(minutosCronometro(inicio, depois(61), 1)).toBe(2);
    expect(minutosCronometro(inicio, depois(5), 1)).toBe(1);
  });

  it("passos de 6 e 15 minutos", () => {
    expect(minutosCronometro(inicio, depois(7 * 60), 6)).toBe(12);
    expect(minutosCronometro(inicio, depois(6 * 60), 6)).toBe(6);
    expect(minutosCronometro(inicio, depois(7 * 60), 15)).toBe(15);
    expect(minutosCronometro(inicio, depois(16 * 60), 15)).toBe(30);
  });

  it("sem tempo decorrido grava o mínimo de um passo; passo inválido vira 1", () => {
    expect(minutosCronometro(inicio, inicio, 15)).toBe(15);
    expect(minutosCronometro(inicio, depois(90), 7)).toBe(2);
  });
});

describe("planilha semanal", () => {
  it("lê h:mm, decimal com vírgula e minutos; vazio é zero; texto inválido é nulo", () => {
    expect(parseHoras("1:30")).toBe(90);
    expect(parseHoras("0:05")).toBe(5);
    expect(parseHoras("1,5")).toBe(90);
    expect(parseHoras("2")).toBe(120);
    expect(parseHoras("45m")).toBe(45);
    expect(parseHoras("")).toBe(0);
    expect(parseHoras("  ")).toBe(0);
    expect(parseHoras("abc")).toBeNull();
    expect(parseHoras("1:75")).toBeNull();
    expect(parseHoras("-1")).toBeNull();
  });

  it("mostra h:mm e deixa vazio o zero", () => {
    expect(formatHM(90)).toBe("1:30");
    expect(formatHM(5)).toBe("0:05");
    expect(formatHM(600)).toBe("10:00");
    expect(formatHM(0)).toBe("");
  });

  it("semana de segunda a domingo a partir de qualquer dia", () => {
    const dias = diasDaSemana(new Date(Date.UTC(2026, 10, 12, 12))); // quinta, 12/11/2026
    expect(dias).toHaveLength(7);
    expect(dias[0].toISOString().slice(0, 10)).toBe("2026-11-09");
    expect(dias[6].toISOString().slice(0, 10)).toBe("2026-11-15");
  });

  it("planeja cada célula: criar, alterar, apagar, juntar, nada e bloqueada", () => {
    expect(planejarCelula([], 0)).toEqual({ op: "nada" });
    expect(planejarCelula([], 30)).toEqual({ op: "criar", minutes: 30 });
    expect(planejarCelula([{ id: "a", minutes: 30, invoiced: false }], 30)).toEqual({ op: "nada" });
    expect(planejarCelula([{ id: "a", minutes: 30, invoiced: false }], 45)).toEqual({ op: "alterar", id: "a", minutes: 45 });
    expect(planejarCelula([{ id: "a", minutes: 30, invoiced: false }], 0)).toEqual({ op: "apagar", ids: ["a"] });
    expect(
      planejarCelula(
        [
          { id: "a", minutes: 30, invoiced: false },
          { id: "b", minutes: 15, invoiced: false },
        ],
        60,
      ),
    ).toEqual({ op: "substituir", ids: ["a", "b"], minutes: 60 });
    expect(planejarCelula([{ id: "a", minutes: 30, invoiced: true }], 30)).toEqual({ op: "nada" });
    expect(planejarCelula([{ id: "a", minutes: 30, invoiced: true }], 0)).toEqual({ op: "bloqueada" });
    expect(planejarCelula([{ id: "a", minutes: 30, invoiced: true }], 60)).toEqual({ op: "bloqueada" });
  });
});

describe("horas por pessoa e lucratividade", () => {
  it("separa faturável de não faturável, calcula % e custo pelo custo/hora", () => {
    const r = resumoPorPessoa([
      { userId: "u1", userName: "Carlos", minutes: 120, faturavel: true, costRate: 6_000 },
      { userId: "u1", userName: "Carlos", minutes: 60, faturavel: false, costRate: 6_000 },
      { userId: "u2", userName: "Ana", minutes: 90, faturavel: true, costRate: null },
    ]);
    expect(r).toEqual([
      { userId: "u2", userName: "Ana", faturaveis: 90, naoFaturaveis: 0, total: 90, pctFaturavel: 100, custo: 0, costRate: null },
      { userId: "u1", userName: "Carlos", faturaveis: 120, naoFaturaveis: 60, total: 180, pctFaturavel: 66.67, custo: 18_000, costRate: 6_000 },
    ]);
    expect(resumoPorPessoa([])).toEqual([]);
  });

  it("custo das horas soma minutos × custo/hora de cada pessoa, arredondado", () => {
    expect(custoDasHoras([{ minutes: 90, costRate: 5_000 }, { minutes: 20, costRate: 3_333 }, { minutes: 60, costRate: null }])).toBe(7_500 + 1_111);
  });

  it("lucro = faturado − despesas − custo das horas; margem sobre o faturado", () => {
    expect(lucratividade({ faturado: 100_000, despesas: 20_000, custoHoras: 30_000 })).toEqual({ lucro: 50_000, margem: 50 });
    expect(lucratividade({ faturado: 0, despesas: 1_000, custoHoras: 0 })).toEqual({ lucro: -1_000, margem: null });
    expect(lucratividade({ faturado: 30_000, despesas: 0, custoHoras: 40_000 })).toEqual({ lucro: -10_000, margem: -33.33 });
  });
});

describe("agregados dos relatórios de projeto", () => {
  it("financeiro por projeto: lucro e margem por linha e no total; projeto sem movimento fica de fora", () => {
    const r = financeiroProjetos([
      { projectId: "p1", name: "Portal", receita: 100_000, despesas: 10_000, custoHoras: 40_000 },
      { projectId: "p2", name: "Auditoria", receita: 0, despesas: 5_000, custoHoras: 0 },
      { projectId: "p3", name: "Parado", receita: 0, despesas: 0, custoHoras: 0 },
    ]);
    expect(r.linhas).toEqual([
      { projectId: "p2", name: "Auditoria", receita: 0, despesas: 5_000, custoHoras: 0, lucro: -5_000, margem: null },
      { projectId: "p1", name: "Portal", receita: 100_000, despesas: 10_000, custoHoras: 40_000, lucro: 50_000, margem: 50 },
    ]);
    expect(r.total).toEqual({ receita: 100_000, despesas: 15_000, custoHoras: 40_000, lucro: 45_000, margem: 45 });
  });

  it("resumo: realizado em % do estimado; sem estimativa, nulo", () => {
    expect(resumoProjeto({ estimado: 200_000, realizado: 150_000 })).toEqual({ pctEstimado: 75 });
    expect(resumoProjeto({ estimado: 200_000, realizado: 27_000 })).toEqual({ pctEstimado: 13.5 });
    expect(resumoProjeto({ estimado: 0, realizado: 10_000 })).toEqual({ pctEstimado: null });
  });
});
