import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { aplicarOperacao, carregarVisiveis, catalogo, lerPreferencia, montarPainel, periodoDoOrcamento, resumoOrcamento, type ItemPainel } from "@/lib/painel/cartoes";
import { formatarIndicador } from "@/lib/relatorios/tabela";
import type { ReportRow } from "@/lib/servicos/relatorios";
import { formatBRL } from "@/lib/contabil/dinheiro";

const BANCOS = [
  { id: "b1", nome: "Conta corrente" },
  { id: "b2", nome: "Poupança" },
];
const cat = catalogo(BANCOS);
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("I10/X24: catálogo de cartões do painel", () => {
  it("um cartão por conta bancária, primeiro, com o nome da conta", () => {
    expect(cat.slice(0, 2)).toEqual([
      { id: "banco:b1", titulo: "Conta corrente", padrao: true },
      { id: "banco:b2", titulo: "Poupança", padrao: true },
    ]);
  });

  it("traz os cartões de hoje e os novos, na ordem padrão", () => {
    expect(ids(cat).slice(2)).toEqual([
      "faturas",
      "contas",
      "tarefas",
      "recebimentos",
      "entradas-saidas",
      "lucro",
      "despesas-revisar",
      "observacao",
      "fluxo-30",
      "indicadores",
      "orcamento",
      "faturaveis",
    ]);
  });

  it("os cartões de hoje aparecem no padrão; os novos começam escondidos", () => {
    const novos = ["fluxo-30", "indicadores", "orcamento", "faturaveis"];
    expect(cat.filter((c) => !c.padrao).map((c) => c.id)).toEqual(novos);
  });

  it("sem id repetido e todo cartão com título", () => {
    expect(new Set(ids(cat)).size).toBe(cat.length);
    expect(cat.every((c) => c.titulo.trim())).toBe(true);
  });

  it("sem conta bancária, o painel começa pelas faturas", () => {
    expect(ids(catalogo([])).slice(0, 1)).toEqual(["faturas"]);
  });
});

describe("I10/X24: painel do usuário a partir do catálogo e da preferência", () => {
  it("sem preferência, a ordem e a visibilidade padrão", () => {
    expect(montarPainel(cat, null)).toEqual(cat.map((c) => ({ id: c.id, visivel: c.padrao })));
  });

  it("com preferência, a ordem guardada; cartão que saiu do catálogo some; repetido conta uma vez", () => {
    const salvo: ItemPainel[] = [
      { id: "lucro", visivel: true },
      { id: "banco:velho", visivel: true },
      { id: "faturas", visivel: false },
      { id: "lucro", visivel: false },
    ];
    const p = montarPainel(cat, salvo);
    expect(p.slice(0, 2)).toEqual([
      { id: "lucro", visivel: true },
      { id: "faturas", visivel: false },
    ]);
    expect(ids(p)).not.toContain("banco:velho");
    expect(p).toHaveLength(cat.length);
  });

  it("cartão novo no catálogo (conta bancária nova) entra no fim com a visibilidade padrão", () => {
    const salvo = montarPainel(cat, null);
    const p = montarPainel(catalogo([...BANCOS, { id: "b3", nome: "Cartão" }]), salvo);
    expect(p.at(-1)).toEqual({ id: "banco:b3", visivel: true });
    expect(ids(p).slice(0, -1)).toEqual(ids(salvo));
  });
});

describe("I10/X24: subir, descer, esconder e mostrar", () => {
  const base = montarPainel(cat, null);

  it("subir troca com o de cima; no primeiro não muda nada", () => {
    expect(ids(aplicarOperacao(base, "subir", "faturas")).slice(0, 3)).toEqual(["banco:b1", "faturas", "banco:b2"]);
    expect(aplicarOperacao(base, "subir", "banco:b1")).toEqual(base);
  });

  it("descer troca com o de baixo; no último não muda nada", () => {
    expect(ids(aplicarOperacao(base, "descer", "banco:b1")).slice(0, 2)).toEqual(["banco:b2", "banco:b1"]);
    expect(aplicarOperacao(base, "descer", "faturaveis")).toEqual(base);
  });

  it("esconder e mostrar mudam só a visibilidade, sem mexer na ordem", () => {
    const esc = aplicarOperacao(base, "esconder", "lucro");
    expect(esc.find((i) => i.id === "lucro")?.visivel).toBe(false);
    expect(ids(esc)).toEqual(ids(base));
    const mos = aplicarOperacao(base, "mostrar", "orcamento");
    expect(mos.find((i) => i.id === "orcamento")?.visivel).toBe(true);
  });

  it("não altera a lista recebida", () => {
    const copia = structuredClone(base);
    aplicarOperacao(base, "descer", "banco:b1");
    aplicarOperacao(base, "esconder", "lucro");
    expect(base).toEqual(copia);
  });

  it("cartão que não existe é recusado", () => {
    expect(() => aplicarOperacao(base, "esconder", "xyz")).toThrow("Cartão não encontrado.");
  });
});

describe("I10/X24: leitura da preferência guardada", () => {
  it("lista válida volta como está", () => {
    expect(lerPreferencia('[{"id":"lucro","visivel":false}]')).toEqual([{ id: "lucro", visivel: false }]);
  });

  it("sem valor, JSON quebrado ou formato errado valem como sem preferência", () => {
    expect(lerPreferencia(undefined)).toBeNull();
    expect(lerPreferencia("{")).toBeNull();
    expect(lerPreferencia('{"id":"lucro"}')).toBeNull();
  });

  it("itens mal formados são ignorados", () => {
    expect(lerPreferencia('[{"id":"lucro","visivel":true},{"id":3},"x",null,{"id":"contas","visivel":"sim"}]')).toEqual([{ id: "lucro", visivel: true }]);
  });
});

describe("Cartão Indicadores: valor no formato do indicador", () => {
  it("dinheiro, porcentagem, dias, vezes e razão", () => {
    expect(formatarIndicador("money", 123456)).toBe(formatBRL(123456));
    expect(formatarIndicador("pct", 12.345)).toBe("12,3%");
    expect(formatarIndicador("days", 32)).toBe("32 dias");
    expect(formatarIndicador("times", 1.5)).toBe("1,50 vezes");
    expect(formatarIndicador("ratio", 2)).toBe("2,00");
  });

  it("sem valor (divisão por zero) vira travessão", () => {
    expect(formatarIndicador("pct", null)).toBe("—");
  });
});

describe("Cartão Orçamento × realizado: acumulado por seção da variação", () => {
  const linha = (conta: string, orcAc: number, realAc: number): ReportRow => ({ cells: [conta, 0, 0, 0, "", orcAc, realAc, realAc - orcAc, ""], kind: "line" });
  const secao = (t: string): ReportRow => ({ cells: [t, null, null, null, "", null, null, null, ""], kind: "section" });

  it("soma orçado e realizado acumulados das linhas de cada seção", () => {
    const rows = [secao("Receitas"), linha("3.1 Vendas", 100000, 90000), linha("3.2 Serviços", 50000, 70000), secao("Custos e despesas"), linha("5.1 Aluguel", 30000, 30000)];
    expect(resumoOrcamento(rows)).toEqual([
      { secao: "Receitas", orcado: 150000, realizado: 160000 },
      { secao: "Custos e despesas", orcado: 30000, realizado: 30000 },
    ]);
  });

  it("sem orçamento (sem linhas), resumo vazio", () => {
    expect(resumoOrcamento([])).toEqual([]);
  });
});

describe("Revisão F1: cartão escondido não consulta nada", () => {
  const cargas = () => ({
    tarefas: { para: ["tarefas"], carregar: vi.fn(async () => ["t1"]) },
    bancos: { para: ["banco:*", "tarefas"], carregar: vi.fn(async () => ["b1"]) },
    razao: { para: ["lucro", "observacao", "indicadores"], carregar: vi.fn(async () => [1, 2]) },
  });

  it("carga só de cartões escondidos não roda e volta null", async () => {
    const c = cargas();
    const r = await carregarVisiveis(["faturas"], c);
    expect(c.tarefas.carregar).not.toHaveBeenCalled();
    expect(c.bancos.carregar).not.toHaveBeenCalled();
    expect(c.razao.carregar).not.toHaveBeenCalled();
    expect(r).toEqual({ tarefas: null, bancos: null, razao: null });
  });

  it("carga usada por um cartão visível roda uma vez só, mesmo servindo a vários", async () => {
    const c = cargas();
    const r = await carregarVisiveis(["lucro", "indicadores", "observacao"], c);
    expect(c.razao.carregar).toHaveBeenCalledTimes(1);
    expect(r.razao).toEqual([1, 2]);
    expect(c.tarefas.carregar).not.toHaveBeenCalled();
  });

  it("banco:* casa qualquer cartão de conta bancária visível", async () => {
    const c = cargas();
    const r = await carregarVisiveis(["banco:abc"], c);
    expect(c.bancos.carregar).toHaveBeenCalledTimes(1);
    expect(r.bancos).toEqual(["b1"]);
    expect(r.tarefas).toBeNull();
  });
});

describe("Revisão S5: período do cartão Orçamento × realizado", () => {
  const hoje = new Date(Date.UTC(2026, 10, 15, 12));

  it("orçamento do ano atual: acumulado até o mês de hoje", () => {
    expect(periodoDoOrcamento(2026, hoje)).toEqual({ mes: 11, rotulo: "jan a nov/2026 · até hoje" });
  });

  it("orçamento de outro ano: o ano inteiro, com o ano do orçamento", () => {
    expect(periodoDoOrcamento(2025, hoje)).toEqual({ mes: 12, rotulo: "jan a dez/2025 · ano inteiro" });
    expect(periodoDoOrcamento(2027, hoje)).toEqual({ mes: 12, rotulo: "jan a dez/2027 · ano inteiro" });
  });

  it("em janeiro do ano atual, só janeiro", () => {
    expect(periodoDoOrcamento(2026, new Date(Date.UTC(2026, 0, 3, 12)))).toEqual({ mes: 1, rotulo: "jan a jan/2026 · até hoje" });
  });
});

describe("Cartões do painel com altura fixa", () => {
  const fonte = fs.readFileSync(path.join(__dirname, "..", "src", "app", "(app)", "page.tsx"), "utf8");

  it("define CELULA, CARTAO e CORPO com as classes do contrato", () => {
    expect(fonte).toContain('const CELULA = "h-[420px] min-w-0";');
    expect(fonte).toContain('const CARTAO = "flex h-full flex-col overflow-hidden";');
    expect(fonte).toContain('const CORPO = "min-h-0 flex-1 overflow-y-auto";');
  });

  it("a grade estica as células e cada célula usa CELULA", () => {
    expect(fonte).toContain("grid items-stretch gap-4 md:grid-cols-2 xl:grid-cols-4");
    expect(fonte).not.toContain("items-start");
    expect(fonte).toContain("<div key={id} className={CELULA}>");
  });

  it("nenhum <Card do arquivo fica sem CARTAO", () => {
    const cards = fonte.match(/<Card\b[^>]*>/g) ?? [];
    expect(cards.length).toBeGreaterThan(0);
    for (const tag of cards) expect(tag).toMatch(/className=\{(CARTAO|cn\(CARTAO, [^}]*\))\}/);
  });

  it("todo <CardBody do arquivo recebe CORPO", () => {
    const corpos = fonte.match(/<CardBody\b[^>]*>/g) ?? [];
    expect(corpos.length).toBeGreaterThan(0);
    for (const tag of corpos) expect(tag).toMatch(/className=\{(CORPO|cn\(CORPO, [^}]*\))\}/);
  });
});
