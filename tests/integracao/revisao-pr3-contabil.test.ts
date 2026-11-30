// Spec 14, frente B: agenda no fuso da empresa (R15, F10), teto da cotação (F8) e horas × taxa (F9), com banco.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { definirFuso, FUSO_PADRAO, today } from "@/lib/contabil/datas";
import { rodarVencidas } from "@/lib/agenda";
import { diaDaRodada } from "@/lib/agenda/vendas";
import { salvarMoeda } from "@/app/acoes/config";
import { comoUsuario, form } from "./sessao";
import { invoiceProject, projectStats } from "@/lib/servicos/projetos";
import { OBS_CENTAVOS_REPARTIDOS } from "@/lib/contabil/projetos";
import { dadosPdf } from "@/lib/documentos/pdf";
import { temaDoDocumento } from "@/lib/documentos/temas";
import { buildReport } from "@/lib/servicos/relatorios";

const memoria = globalThis as unknown as { __fusoCarregado?: Promise<void> };

afterEach(async () => {
  await prisma.company.updateMany({ data: { timezone: FUSO_PADRAO } });
  definirFuso(FUSO_PADRAO);
  memoria.__fusoCarregado = undefined;
});
afterAll(() => prisma.$disconnect());

describe("R15: dia da rodada da agenda de vendas no fuso da empresa", () => {
  // F10: o fuso é carregado por rodarVencidas (o caminho do `npm run agenda`), não mais dentro de diaDaRodada
  const diaNaRodada = async (agora: Date) => {
    const rotina = { chave: `teste:vendas:${Date.now()}`, titulo: "Dia da rodada de vendas", rodar: async (a: Date) => diaDaRodada(a).toISOString() };
    return (await rodarVencidas(agora, [rotina]))[0].mensagem;
  };

  it("empresa em Tóquio: 20h UTC de 15/11 já é 16/11 (em São Paulo ainda seria 15/11)", async () => {
    await prisma.company.updateMany({ data: { timezone: "Asia/Tokyo" } });
    memoria.__fusoCarregado = undefined; // processo novo: o fuso ainda não foi lido do banco
    expect(await diaNaRodada(new Date("2026-11-15T20:00:00Z"))).toBe("2026-11-16T12:00:00.000Z");
  });

  it("empresa em São Paulo continua com o dia de São Paulo", async () => {
    memoria.__fusoCarregado = undefined;
    expect(await diaNaRodada(new Date("2026-11-16T01:30:00Z"))).toBe("2026-11-15T12:00:00.000Z");
  });
});

describe("Revisão da frente B, F8: cadastro de moeda recusa cotação acima do teto", () => {
  it("1e21 é recusada com a mensagem do teto; 5,4321 é aceita", async () => {
    await comoUsuario("ADMIN");
    const r = await salvarMoeda(undefined as never, form({ code: "XTS", name: "Moeda de teste", rate: "1e21", enabled: "on" }));
    expect(r).toEqual({ error: "Cotação inválida: informe um valor maior que zero e até 1.000.000." });
    expect(await salvarMoeda(undefined as never, form({ code: "XTS", name: "Moeda de teste", rate: "5,4321", enabled: "on" }))).toEqual({ ok: "Moeda salva." });
    await prisma.currency.delete({ where: { code: "XTS" } });
  });
});

describe("Revisão da frente B, F9 (R12): horas × taxa nos números do projeto e no relatório = minutos × taxa / 60", () => {
  const novoProjeto = async (rate: number, minutos: number[]) => {
    const contactId = (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
    const userId = (await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })).id;
    const p = await prisma.project.create({ data: { name: `F9 ${rate} ${minutos.join("-")} ${Date.now()}`, contactId, status: "IN_PROGRESS" } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Consultoria", rate } });
    for (const [k, minutes] of minutos.entries()) await prisma.timeEntry.create({ data: { taskId: t.id, userId, date: new Date(Date.UTC(2024, 6, k + 1, 12)), minutes } });
    return p;
  };

  it("11 min a R$ 1,50/h = 27,5 → 28 centavos no valor da tarefa (antes 27, por (11/60) × 150 = 27,4999…)", async () => {
    const p = await novoProjeto(150, [11]);
    expect((await projectStats(p.id)).tasks.map((t) => t.value)).toEqual([28]);
  });

  it("relatório de horas: 3 × 1 min a R$ 0,30/h somam 2 centavos (1,5 arredondado uma vez), repartidos por maior resto", async () => {
    const p = await novoProjeto(30, [1, 1, 1]);
    const r = (await buildReport("horas-detalhadas", { inicio: "2024-07-01", fim: "2024-07-31", projeto: p.id }))!;
    expect(r.rows.map((l) => l.cells.at(-1))).toEqual([1, 1, 0, 2]);
  });
});

describe("Revisão da frente B, F10: toda rotina da agenda (npm run agenda) vê o dia no fuso da empresa", () => {
  it("rotina qualquer rodada por rodarVencidas, empresa em Tóquio: today() já é 16/11 às 20h UTC de 15/11", async () => {
    await prisma.company.updateMany({ data: { timezone: "Asia/Tokyo" } });
    memoria.__fusoCarregado = undefined; // processo novo do `npm run agenda`
    const rotina = { chave: `teste:fuso:${Date.now()}`, titulo: "Dia da rodada", rodar: async (agora: Date) => today(agora).toISOString() };
    const [r] = await rodarVencidas(new Date("2026-11-15T20:00:00Z"), [rotina]);
    expect(r).toMatchObject({ status: "OK", mensagem: "2026-11-16T12:00:00.000Z" });
  });
});

describe("Revisão 2 da frente B, G2: fatura do projeto com a observação do rateio de centavos", () => {
  it("3 × 1 min a R$ 0,30/h no DETALHADO: linhas 1, 1 e 0 centavo e a observação nas observações da fatura", async () => {
    await comoUsuario("FINANCEIRO");
    const contactId = (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
    const userId = (await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })).id;
    const p = await prisma.project.create({ data: { name: `G2 ${Date.now()}`, contactId, status: "IN_PROGRESS" } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Suporte", rate: 30 } });
    for (const k of [1, 2, 3]) await prisma.timeEntry.create({ data: { taskId: t.id, userId, date: new Date(Date.UTC(2026, 10, k, 12)), minutes: 1 } });
    const id = await invoiceProject(p.id, "Teste", { horas: "DETALHADO", despesas: "NENHUMA" });
    const fatura = await prisma.document.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } });
    expect(fatura.lines.map((l) => l.lineAmount)).toEqual([1, 1, 0]);
    // H3: a observação não vai para as observações do documento; o PDF a mostra à parte e o tema vale normalmente
    expect(fatura.terms).toBe("");
    const pdf = (await dadosPdf(id))!;
    expect(pdf.observacao).toBe(OBS_CENTAVOS_REPARTIDOS);
    expect(pdf.terms).toBe((await temaDoDocumento(fatura.themeId)).terms);
    // a linha editada deixa de ter centavo redistribuído (1 min a R$ 0,30/h = 1 centavo): a observação some
    const ultima = await prisma.documentLine.findFirstOrThrow({ where: { documentId: id }, orderBy: { position: "desc" } });
    await prisma.documentLine.update({ where: { id: ultima.id }, data: { unitPrice: 1 } });
    expect((await dadosPdf(id))!.observacao).toBe("");
  });
});

describe("Revisão 2 da frente B, G3: a fatura manda, por projeto (números, tela e relatório repartem como a fatura)", () => {
  const contato = async () => (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
  const usuarioId = async () => (await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })).id;
  /** Projeto com uma tarefa por item de `tarefas` (minutos dos apontamentos), todas a R$ 0,30/h, no mês (0 = jan) de 2023. */
  const projeto = async (nome: string, tarefas: number[][], mes = 2) => {
    const p = await prisma.project.create({ data: { name: `${nome} ${Date.now()}`, contactId: await contato(), status: "IN_PROGRESS" } });
    for (const [i, minutos] of tarefas.entries()) {
      const t = await prisma.projectTask.create({ data: { projectId: p.id, name: `T${i}`, rate: 30 } });
      for (const [k, minutes] of minutos.entries()) await prisma.timeEntry.create({ data: { taskId: t.id, userId: await usuarioId(), date: new Date(Date.UTC(2023, mes, 1 + i * 5 + k, 12)), minutes } });
    }
    return p;
  };

  it("projectStats: duas tarefas de 1 min a R$ 0,30/h valem 1 centavo no projeto (como a fatura), não 1 + 1; cada apontamento traz o valor do rateio", async () => {
    const p = await projeto("G3 stats", [[1], [1]], 1);
    const { tasks, timeAndExpenses } = await projectStats(p.id);
    expect(tasks.map((t) => t.value)).toEqual([1, 0]);
    expect(tasks.flatMap((t) => t.entries.map((e) => e.value))).toEqual([1, 0]);
    expect(timeAndExpenses).toBe(1);
  });

  it("H4: relatório com filtro de data reparte sobre todos os apontamentos do projeto e mostra o mesmo valor da tela", async () => {
    // 3 × 1 min a R$ 0,30/h em 01, 02 e 03/04: o projeto reparte 2 centavos em 1, 1 e 0; o dia 03 vale 0 na tela
    const p = await projeto("H4 filtro", [[1, 1, 1]], 3);
    const tela = (await projectStats(p.id)).tasks.flatMap((t) => t.entries.map((e) => [e.date.toISOString().slice(0, 10), e.value]));
    expect(tela).toContainEqual(["2023-04-03", 0]);
    const r = (await buildReport("horas-detalhadas", { inicio: "2023-04-03", fim: "2023-04-03", projeto: p.id }))!;
    expect(r.rows.map((l) => l.cells.at(-1))).toEqual([0, 0]);
  });

  it("relatório Horas detalhadas reparte por projeto, não entre projetos", async () => {
    await projeto("G3 rel A", [[1, 1, 1]]);
    await projeto("G3 rel B", [[1, 1, 1]]);
    const r = (await buildReport("horas-detalhadas", { inicio: "2023-03-01", fim: "2023-03-31" }))!;
    // as linhas saem por data (as dos dois projetos se intercalam); cada projeto reparte os seus 1,5 centavo
    const doProjeto = (nome: string) => r.rows.filter((l) => String(l.cells[2]).startsWith(nome)).map((l) => l.cells.at(-1));
    expect([doProjeto("G3 rel A"), doProjeto("G3 rel B"), r.rows.at(-1)!.cells.at(-1)]).toEqual([[1, 1, 0], [1, 1, 0], 4]);
  });
});
