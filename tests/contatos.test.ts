// Spec 04: regras puras de contatos (listas inteligentes, colunas, CPF/CNPJ, links, chave Pix, mescla).
import { describe, expect, it } from "vitest";
import type { Prisma } from "@prisma/client";
import { COLUNAS_CONTATOS, filtroContatos, filtrosAtivos, lerFiltrosContatos, ordenarContatos, type LinhaContato, type Saldos } from "@/lib/contatos/filtro";
import { documentoLimpo, montarLink, normalizarChavePix, planoMescla, validarModeloLink, tipoDocumento, validarChavePix, validarCnpj, validarCpf } from "@/lib/contabil/contatos";

describe("filtroContatos (listas inteligentes)", () => {
  const hoje = new Date(Date.UTC(2026, 10, 14, 12));
  const saldos: Saldos = new Map([
    ["a", { receber: 50_000, pagar: 0 }],
    ["b", { receber: 1_000, pagar: 20_000 }],
    ["c", { receber: 0, pagar: 0 }],
  ]);
  const and = (sp: Record<string, string>) => filtroContatos(sp, hoje, saldos).where.AND as Prisma.ContactWhereInput[];

  it("sem filtros fica só a aba Todos (ativos)", () => {
    expect(and({})).toEqual([{ archived: false }]);
  });

  it("aba e busca por nome ou e-mail (busca parcial de CPF/CNPJ saiu, spec seguranca-dados)", () => {
    expect(and({ aba: "fornecedores", q: " Abreu " })).toEqual([
      { archived: false, isSupplier: true },
      { OR: [{ name: { contains: "Abreu" } }, { email: { contains: "Abreu" } }] },
    ]);
  });

  it("tipo cliente, fornecedor ou ambos", () => {
    expect(and({ tipo: "cliente" })[1]).toEqual({ isCustomer: true });
    expect(and({ tipo: "fornecedor" })[1]).toEqual({ isSupplier: true });
    expect(and({ tipo: "ambos" })[1]).toEqual({ isCustomer: true, isSupplier: true });
  });

  it("grupo pelo id e 'sem' para contatos sem grupo", () => {
    expect(and({ grupo: "g1" })[1]).toEqual({ groupId: "g1" });
    expect(and({ grupo: "sem" })[1]).toEqual({ groupId: null });
  });

  it("saldo a receber e a pagar maior que viram lista de ids", () => {
    expect(and({ receber: "100,00" })[1]).toEqual({ id: { in: ["a"] } });
    expect(and({ pagar: "100" })[1]).toEqual({ id: { in: ["b"] } });
    expect(and({ receber: "5,00", pagar: "100" })[1]).toEqual({ id: { in: ["b"] } });
    expect(and({ receber: "1.000,00" })[1]).toEqual({ id: { in: [] } });
  });

  it("vencidos: fatura ou conta aprovada com saldo e vencimento antes de hoje", () => {
    expect(and({ vencidos: "1" })[1]).toEqual({ documents: { some: { type: { in: ["INVOICE", "BILL"] }, status: "AUTHORISED", amountDue: { gt: 0 }, dueDate: { lt: hoje } } } });
  });

  it("sem movimento há N dias: nenhum documento emitido nem pagamento desde a data", () => {
    const desde = new Date(Date.UTC(2026, 9, 15, 12));
    expect(and({ parado: "30" })[1]).toEqual({ documents: { none: { OR: [{ issueDate: { gte: desde } }, { payments: { some: { date: { gte: desde } } } }] } } });
  });

  it("cidade e UF do endereço de cobrança", () => {
    expect(and({ cidade: "Santos", uf: "sp" }).slice(1)).toEqual([{ billingCity: { contains: "Santos" } }, { billingState: "SP" }]);
  });

  it("valores inválidos são ignorados", () => {
    expect(and({ tipo: "outro", receber: "abc", pagar: "-5", parado: "-3", vencidos: "sim", aba: "nada" })).toEqual([{ archived: false }]);
  });

  it("conta os filtros ligados (aba e busca não contam)", () => {
    expect(filtrosAtivos(lerFiltrosContatos({ q: "x", aba: "clientes" }))).toBe(0);
    expect(filtrosAtivos(lerFiltrosContatos({ tipo: "ambos", grupo: "g1", receber: "0", vencidos: "1", parado: "10", cidade: "A", uf: "SP" }))).toBe(7);
  });
});

describe("CPF e CNPJ (dígitos verificadores)", () => {
  it("CPF válido com e sem pontuação", () => {
    expect(validarCpf("529.982.247-25")).toBe(true);
    expect(validarCpf("52998224725")).toBe(true);
  });

  it("CPF com dígito errado, repetido, curto ou com letras é inválido", () => {
    expect(validarCpf("529.982.247-24")).toBe(false);
    expect(validarCpf("111.111.111-11")).toBe(false);
    expect(validarCpf("1234567890")).toBe(false);
    expect(validarCpf("5299822472a")).toBe(false);
  });

  it("CNPJ válido com e sem pontuação", () => {
    expect(validarCnpj("11.222.333/0001-81")).toBe(true);
    expect(validarCnpj("11222333000181")).toBe(true);
  });

  it("CNPJ alfanumérico (letras nas 12 primeiras posições)", () => {
    expect(validarCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(validarCnpj("12abc34501de35")).toBe(true);
    expect(validarCnpj("12.ABC.345/01DE-36")).toBe(false);
  });

  it("CNPJ com dígito errado ou repetido é inválido", () => {
    expect(validarCnpj("11.222.333/0001-80")).toBe(false);
    expect(validarCnpj("00.000.000/0000-00")).toBe(false);
    expect(validarCnpj("11.222.333/0001-8")).toBe(false);
  });

  it("tipoDocumento diz CPF, CNPJ ou null; documentoLimpo tira a pontuação", () => {
    expect(tipoDocumento("529.982.247-25")).toBe("CPF");
    expect(tipoDocumento("11.222.333/0001-81")).toBe("CNPJ");
    expect(tipoDocumento("123")).toBeNull();
    expect(documentoLimpo("12.abc.345/01de-35")).toBe("12ABC34501DE35");
  });
});

describe("validarChavePix", () => {
  it("aceita cada tipo no formato certo", () => {
    expect(validarChavePix("CPF", "529.982.247-25")).toBeNull();
    expect(validarChavePix("CNPJ", "11222333000181")).toBeNull();
    expect(validarChavePix("EMAIL", "financeiro@empresa.com.br")).toBeNull();
    expect(validarChavePix("TELEFONE", "+55 (11) 98877-6655")).toBeNull();
    expect(validarChavePix("TELEFONE", "+551140021100")).toBeNull();
    expect(validarChavePix("ALEATORIA", "123e4567-e89b-12d3-a456-426614174000")).toBeNull();
  });

  it("recusa chave que não combina com o tipo", () => {
    expect(validarChavePix("CPF", "529.982.247-24")).toBe("Chave Pix: CPF inválido.");
    expect(validarChavePix("CNPJ", "11.222.333/0001-80")).toBe("Chave Pix: CNPJ inválido.");
    expect(validarChavePix("EMAIL", "financeiro@empresa")).toBe("Chave Pix: e-mail inválido.");
    expect(validarChavePix("TELEFONE", "(11) 98877-6655")).toBe("Chave Pix: telefone deve ter +55, DDD e número.");
    expect(validarChavePix("TELEFONE", "+1 202 555 0100")).toBe("Chave Pix: telefone deve ter +55, DDD e número.");
    expect(validarChavePix("ALEATORIA", "123e4567e89b12d3a456426614174000")).toBe("Chave Pix: chave aleatória deve ter o formato 8-4-4-4-12.");
  });

  it("exige tipo conhecido e chave preenchida", () => {
    expect(validarChavePix("BOLETO", "x")).toBe("Escolha o tipo da chave Pix.");
    expect(validarChavePix("", "x")).toBe("Escolha o tipo da chave Pix.");
    expect(validarChavePix("EMAIL", "  ")).toBe("Informe a chave Pix.");
  });

  it("normaliza a chave para gravar", () => {
    expect(normalizarChavePix("CPF", "529.982.247-25")).toBe("52998224725");
    expect(normalizarChavePix("TELEFONE", "+55 (11) 98877-6655")).toBe("+5511988776655");
    expect(normalizarChavePix("EMAIL", " Fin@Empresa.COM ")).toBe("fin@empresa.com");
    expect(normalizarChavePix("ALEATORIA", "123E4567-E89B-12D3-A456-426614174000")).toBe("123e4567-e89b-12d3-a456-426614174000");
  });
});

describe("colunas e ordenação da lista de contatos", () => {
  const linha = (nome: string, extra: Partial<LinhaContato> = {}): LinhaContato => ({ id: nome, nome, email: "", telefone: "", documento: "", grupo: "", cidade: "", deve: 0, devem: 0, movimento: null, ...extra });
  const linhas = [
    linha("Beta", { devem: 500, cidade: "Santos – SP", movimento: new Date("2026-10-01T12:00:00Z") }),
    linha("alfa", { devem: 500, grupo: "Clubes", movimento: new Date("2026-11-01T12:00:00Z") }),
    linha("Ágata", { devem: 9_000, deve: 100, grupo: "Agro" }),
    linha("Zeta"),
  ];
  const nomes = (ordem: string, dir: "asc" | "desc") => ordenarContatos(linhas, ordem, dir).map((l) => l.nome);

  it("menu tem as 8 colunas da spec", () => {
    expect(COLUNAS_CONTATOS.map((c) => c.chave)).toEqual(["email", "telefone", "documento", "grupo", "cidade", "deve", "devem", "movimento"]);
  });

  it("nome em ordem alfabética sem diferenciar acento e maiúscula", () => {
    expect(nomes("nome", "asc")).toEqual(["Ágata", "alfa", "Beta", "Zeta"]);
    expect(nomes("nome", "desc")).toEqual(["Zeta", "Beta", "alfa", "Ágata"]);
  });

  it("valores: maior primeiro no desc e empate desfeito pelo nome", () => {
    expect(nomes("devem", "desc")).toEqual(["Ágata", "alfa", "Beta", "Zeta"]);
    expect(nomes("devem", "asc")).toEqual(["Zeta", "alfa", "Beta", "Ágata"]);
  });

  it("vazio fica no fim nas duas direções (grupo, cidade, último movimento)", () => {
    expect(nomes("grupo", "asc")).toEqual(["Ágata", "alfa", "Beta", "Zeta"]);
    expect(nomes("grupo", "desc")).toEqual(["alfa", "Ágata", "Beta", "Zeta"]);
    expect(nomes("movimento", "desc")).toEqual(["alfa", "Beta", "Ágata", "Zeta"]);
    expect(nomes("cidade", "asc")[0]).toBe("Beta");
  });

  it("ordem desconhecida cai no nome e não muda a lista original", () => {
    expect(nomes("x", "asc")).toEqual(["Ágata", "alfa", "Beta", "Zeta"]);
    expect(linhas.map((l) => l.nome)).toEqual(["Beta", "alfa", "Ágata", "Zeta"]);
  });
});

describe("planoMescla", () => {
  it("uma linha por tipo de registro, com singular e plural", () => {
    expect(planoMescla({ documentos: 3, lancamentos: 1, notas: 0, projetos: 2, anexos: 1 }).map((p) => p.texto)).toEqual(["3 documentos", "1 linha do razão", "0 notas", "2 projetos", "1 anexo"]);
  });
});

describe("links para sistemas externos", () => {
  const c = { document: "11.222.333/0001-81", name: "Café & Cia Ltda", email: "fin@cafe.com" };

  it("troca {documento}, {nome} e {email} com codificação", () => {
    expect(montarLink("https://consulta.exemplo/cnpj/{documento}", c)).toBe("https://consulta.exemplo/cnpj/11222333000181");
    expect(montarLink("https://crm.exemplo/busca?q={nome}&e={email}", c)).toBe("https://crm.exemplo/busca?q=Caf%C3%A9%20%26%20Cia%20Ltda&e=fin%40cafe.com");
    expect(montarLink("http://intranet.local/c?d={documento}&d2={documento}", { ...c, document: "" })).toBe("http://intranet.local/c?d=&d2=");
  });

  it("valor do contato não consegue trocar o destino do link", () => {
    expect(montarLink("https://a.exemplo/?n={nome}", { ...c, name: "x/../../@evil.com#" })).toBe("https://a.exemplo/?n=x%2F..%2F..%2F%40evil.com%23");
  });

  it("só http e https", () => {
    expect(montarLink("javascript:alert(1)//{nome}", c)).toBeNull();
    expect(montarLink("data:text/html,{nome}", c)).toBeNull();
    expect(montarLink("ftp://a.exemplo/{documento}", c)).toBeNull();
    expect(montarLink("{nome}", { ...c, name: "https://evil.com" })).toBeNull();
  });

  it("valida o modelo antes de salvar", () => {
    expect(validarModeloLink("https://consulta.exemplo/{documento}")).toBeNull();
    expect(validarModeloLink("consulta.exemplo/{documento}")).toBe("O link precisa começar com http:// ou https://.");
    expect(validarModeloLink("javascript:alert(1)")).toBe("O link precisa começar com http:// ou https://.");
    expect(validarModeloLink("https://a.exemplo/{cpf}")).toBe("Marcador desconhecido: {cpf}. Use {documento}, {nome} ou {email}.");
    expect(validarModeloLink("https://")).toBe("Link inválido.");
  });
});
