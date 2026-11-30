// fiscal-reforma (A4): a tela "Reforma tributária" pelo caminho real — as ações ligam e salvam a
// URL (salvarReforma), o "Testar" devolve a versão com fetch simulado (testarCalculadora) e a
// nominal de 2027 é cadastrada (salvarAliquotaNominal). Validações dos campos ficam no fim.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { estadoCalculadora } from "@/lib/fiscal/reforma";
import {
  anoValido,
  competenciaValida,
  percento,
} from "@/lib/fiscal/config-reforma";
import {
  salvarAliquotaNominal,
  salvarReforma,
  testarCalculadora,
} from "@/app/acoes/reforma";
import { comoUsuario, form } from "./sessao";

const versaoDe = (corpo: unknown): typeof fetch =>
  (async () => new Response(JSON.stringify(corpo), { status: 200 })) as typeof fetch;

const foraDoAr = (async () => {
  throw new Error("connect ECONNREFUSED");
}) as typeof fetch;

afterAll(async () => {
  // Os outros arquivos esperam a empresa como veio do seed: volta o estado padrão da reforma.
  await prisma.company.update({
    where: { id: "empresa" },
    data: { reformaAtiva: false, reformaRegime: "REGULAR", reformaContabilizar: false, calculadoraUrl: "", calculadoraSnUrl: "" },
  });
  await prisma.aliquotaNominal.deleteMany({ where: { ano: { gt: 2026 } } });
  await prisma.$disconnect();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fiscal-reforma (A4): salvarReforma", () => {
  beforeEach(async () => {
    await comoUsuario("ADMIN");
    await prisma.company.update({
      where: { id: "empresa" },
      data: { reformaAtiva: false, reformaRegime: "REGULAR", reformaContabilizar: false, calculadoraUrl: "", calculadoraSnUrl: "" },
    });
  });

  it("liga o cálculo, escolhe o regime/contabilização e salva as URLs", async () => {
    const r = await salvarReforma(
      undefined,
      form({
        reformaAtiva: "on",
        reformaRegime: "SIMPLES",
        reformaContabilizar: "on",
        calculadoraUrl: "http://calc:8080/api",
        calculadoraSnUrl: "http://calc-simples:8082/api",
      }),
    );
    expect(r).toEqual({ ok: "Configuração da reforma salva." });
    const empresa = await prisma.company.findFirstOrThrow();
    expect(empresa.reformaAtiva).toBe(true);
    expect(empresa.reformaRegime).toBe("SIMPLES");
    expect(empresa.reformaContabilizar).toBe(true);
    expect(empresa.calculadoraUrl).toBe("http://calc:8080/api");
    expect(empresa.calculadoraSnUrl).toBe("http://calc-simples:8082/api");
  });

  it("desliga e limpa as URLs", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { reformaAtiva: true, calculadoraUrl: "http://calc:8080/api" } });
    await salvarReforma(undefined, form({ reformaRegime: "REGULAR", calculadoraUrl: "", calculadoraSnUrl: "" }));
    const empresa = await prisma.company.findFirstOrThrow();
    expect(empresa.reformaAtiva).toBe(false);
    expect(empresa.calculadoraUrl).toBe("");
  });

  it("recusa regime e URL inválidos", async () => {
    expect(await salvarReforma(undefined, form({ reformaRegime: "OUTRO" }))).toEqual({ error: "Regime inválido." });
    expect(await salvarReforma(undefined, form({ calculadoraUrl: "ftp://calc:8080" }))).toEqual({
      error: "Informe uma URL http(s) ou deixe vazia.",
    });
  });
});

describe("fiscal-reforma (A4): testarCalculadora", () => {
  beforeEach(async () => {
    await comoUsuario("ADMIN");
    await prisma.company.update({
      where: { id: "empresa" },
      data: { reformaAtiva: true, reformaRegime: "REGULAR", calculadoraUrl: "http://calc:8080/api", calculadoraSnUrl: "" },
    });
  });

  it("com fetch simulado devolve a versão que a calculadora informou", async () => {
    vi.stubGlobal("fetch", versaoDe({ versao: "1.7.2" }));
    expect(await testarCalculadora(undefined, form({}))).toEqual({ ok: "Calculadora respondeu: versão 1.7.2." });
    expect(await estadoCalculadora()).toEqual({
      ativa: true,
      regime: "REGULAR",
      url: "http://calc:8080/api",
      versao: "1.7.2",
      erro: "",
    });
  });

  it("resposta sem campo de versão devolve 'desconhecida'", async () => {
    vi.stubGlobal("fetch", versaoDe({ status: { version: "9.9.9" } }));
    expect(await testarCalculadora(undefined, form({}))).toEqual({ ok: "Calculadora respondeu: versão 9.9.9." });
  });

  it("porta fechada devolve o erro, sem lançar", async () => {
    vi.stubGlobal("fetch", foraDoAr);
    const r = await testarCalculadora(undefined, form({}));
    expect((r as { error?: string }).error).toContain("Calculadora da reforma fora do ar: connect ECONNREFUSED.");
  });

  it("sem URL configurada pede para salvar antes de testar", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { calculadoraUrl: "" } });
    expect(await testarCalculadora(undefined, form({}))).toEqual({
      error: "Calculadora da reforma fora do ar: informe a URL e salve antes de testar.",
    });
  });

  it("o env vale mais que o campo da empresa", async () => {
    vi.stubEnv("CALCULADORA_URL", "http://do-env:8080/api");
    vi.stubGlobal("fetch", versaoDe({ versao: "1.7.2" }));
    const estado = await estadoCalculadora();
    expect(estado.url).toBe("http://do-env:8080/api");
    expect(estado.versao).toBe("1.7.2");
  });
});

describe("fiscal-reforma (A4): salvarAliquotaNominal", () => {
  beforeEach(async () => {
    await comoUsuario("ADMIN");
    await prisma.aliquotaNominal.deleteMany({ where: { ano: { gt: 2026 } } });
  });

  it("cadastra a nominal de 2027 (8,8 / 0,05 / 0,05) e ela aparece na tabela", async () => {
    expect(await salvarAliquotaNominal(undefined, form({ ano: "2027", cbs: "8,8", ibsUf: "0,05", ibsMun: "0,05" }))).toEqual({
      ok: "Alíquotas nominais salvas.",
    });
    const a = await prisma.aliquotaNominal.findUniqueOrThrow({ where: { ano: 2027 } });
    expect(a.cbs).toBe(8.8);
    expect(a.ibsUf).toBe(0.05);
    expect(a.ibsMun).toBe(0.05);
    const tabela = await prisma.aliquotaNominal.findMany({ orderBy: { ano: "desc" } });
    expect(tabela[0].ano).toBe(2027);
  });

  it("atualiza a edição anterior em vez de duplicar o ano", async () => {
    await salvarAliquotaNominal(undefined, form({ ano: "2028", cbs: "5", ibsUf: "1", ibsMun: "1" }));
    await salvarAliquotaNominal(undefined, form({ ano: "2028", cbs: "6", ibsUf: "2", ibsMun: "3" }));
    const todas = await prisma.aliquotaNominal.findMany({ where: { ano: 2028 } });
    expect(todas).toHaveLength(1);
    expect(todas[0].cbs).toBe(6);
  });
});

describe("fiscal-reforma: validações dos campos da tela", () => {
  it("percento", () => {
    expect(percento(form({ cbs: "8,8" }), "cbs")).toBe(8.8);
    expect(percento(form({ cbs: "0.05" }), "cbs")).toBe(0.05);
    expect(percento(form({ cbs: "100" }), "cbs")).toBe(100);
    expect(() => percento(form({ cbs: "" }), "cbs")).toThrow("Alíquota inválida.");
    expect(() => percento(form({ cbs: "abc" }), "cbs")).toThrow("Alíquota inválida.");
    expect(() => percento(form({ cbs: "-1" }), "cbs")).toThrow("Alíquota inválida.");
    expect(() => percento(form({ cbs: "100,01" }), "cbs")).toThrow("Alíquota inválida.");
  });

  it("anoValido", () => {
    expect(anoValido(form({ ano: "2026" }), "ano")).toBe(2026);
    expect(anoValido(form({ ano: "2099" }), "ano")).toBe(2099);
    expect(() => anoValido(form({ ano: "2025" }), "ano")).toThrow("Ano inválido.");
    expect(() => anoValido(form({ ano: "2100" }), "ano")).toThrow("Ano inválido.");
    expect(() => anoValido(form({ ano: "2027,5" }), "ano")).toThrow("Ano inválido.");
    expect(() => anoValido(form({ ano: "" }), "ano")).toThrow("Ano inválido.");
  });

  it("competenciaValida", () => {
    expect(competenciaValida(form({ competencia: "2027-01" }), "competencia")).toBe("2027-01");
    expect(() => competenciaValida(form({ competencia: "2027/01" }), "competencia")).toThrow("Competência inválida (AAAA-MM).");
    expect(() => competenciaValida(form({ competencia: "01-2027" }), "competencia")).toThrow("Competência inválida (AAAA-MM).");
    expect(() => competenciaValida(form({ competencia: "" }), "competencia")).toThrow("Competência inválida (AAAA-MM).");
  });
});
