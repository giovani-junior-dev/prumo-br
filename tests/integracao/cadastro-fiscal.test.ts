// A5 e A8 (busca): cadastro fiscal da reforma — NCM, NBS, CST, cClassTrib, atividade do Simples,
// município IBGE do contato e da empresa, e a rota de busca nas tabelas da calculadora.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { salvarItem, salvarContato } from "@/app/acoes/cadastros";
import { salvarEmpresa } from "@/app/acoes/config";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(async () => {
  await prisma.item.deleteMany({ where: { code: { startsWith: "FISC" } } });
  await prisma.contact.deleteMany({ where: { name: { startsWith: "Contato Fiscal" } } });
  await prisma.$disconnect();
});

const chamar = async (tipo: string, q: string) => {
  const { GET } = await import("@/app/api/fiscal/dados-abertos/[tipo]/route");
  return GET(new Request(`http://x/api/fiscal/dados-abertos/${tipo}?q=${encodeURIComponent(q)}`), { params: Promise.resolve({ tipo }) });
};

describe("cadastro fiscal — produto (A5)", () => {
  it("recusa NBS com 8 dígitos, NCM com 7, CST com 2 e cClassTrib com 5", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarItem(undefined, form({ code: "FISC1", name: "Produto teste", nbs: "12201120" })))?.error).toBe("NBS deve ter 9 dígitos.");
    expect((await salvarItem(undefined, form({ code: "FISC1", name: "Produto teste", ncm: "1220112" })))?.error).toBe("NCM deve ter 8 dígitos.");
    expect((await salvarItem(undefined, form({ code: "FISC1", name: "Produto teste", cstIbsCbs: "20" })))?.error).toBe("CST deve ter 3 dígitos.");
    expect((await salvarItem(undefined, form({ code: "FISC1", name: "Produto teste", cClassTrib: "20002" })))?.error).toBe("cClassTrib deve ter 6 dígitos.");
    expect(await prisma.item.count({ where: { code: "FISC1" } })).toBe(0);
  });

  it("salva com NBS 122011200, CST 200, cClassTrib 200028 e atividade do Simples", async () => {
    await comoUsuario("ADMIN");
    await destinoDoRedirect(
      salvarItem(undefined, form({ code: "FISC2", name: "Produto fiscal", nbs: "122011200", cstIbsCbs: "200", cClassTrib: "200028", cAtivSN: "01" })),
    );
    expect(await prisma.item.findUniqueOrThrow({ where: { code: "FISC2" } })).toMatchObject({
      ncm: "",
      nbs: "122011200",
      cstIbsCbs: "200",
      cClassTrib: "200028",
      cAtivSN: "01",
    });
  });

  it("campos vazios são aceitos e a edição grava os novos", async () => {
    await comoUsuario("ADMIN");
    await destinoDoRedirect(salvarItem(undefined, form({ code: "FISC3", name: "Sem classificação" })));
    expect(await prisma.item.findUniqueOrThrow({ where: { code: "FISC3" } })).toMatchObject({ ncm: "", nbs: "", cstIbsCbs: "", cClassTrib: "", cAtivSN: "" });
    const { id } = await prisma.item.findUniqueOrThrow({ where: { code: "FISC3" }, select: { id: true } });
    await destinoDoRedirect(salvarItem(undefined, form({ id, code: "FISC3", name: "Sem classificação", ncm: "12345678" })));
    expect((await prisma.item.findUniqueOrThrow({ where: { code: "FISC3" } })).ncm).toBe("12345678");
  });
});

describe("cadastro fiscal — município IBGE (A5)", () => {
  it("empresa salva com 4314902 e recusa 12", async () => {
    await comoUsuario("ADMIN");
    const antes = await prisma.company.findFirstOrThrow();
    const dadosEmpresa = { name: antes.name, legalName: antes.legalName, cnpj: antes.cnpj, email: antes.email };
    expect((await salvarEmpresa(undefined, form({ ...dadosEmpresa, municipioIbge: "12" })))?.error).toBe("Município IBGE inválido (7 dígitos).");
    expect((await salvarEmpresa(undefined, form({ ...dadosEmpresa, municipioIbge: "4314902" })))?.ok).toBeTruthy();
    expect((await prisma.company.findFirstOrThrow()).municipioIbge).toBe("4314902");
    await prisma.company.update({ where: { id: antes.id }, data: { municipioIbge: antes.municipioIbge } });
  });

  it("contato salva o município IBGE e recusa formato errado", async () => {
    await comoUsuario("ADMIN");
    expect((await salvarContato(undefined, form({ name: "Contato Fiscal Um", municipioIbge: "431" })))?.error).toBe("Município IBGE inválido (7 dígitos).");
    const destino = await destinoDoRedirect(salvarContato(undefined, form({ name: "Contato Fiscal Um", municipioIbge: "4314902" })));
    const id = /\/contatos\/([^?]+)/.exec(destino)?.[1] ?? destino;
    expect((await prisma.contact.findUniqueOrThrow({ where: { id } })).municipioIbge).toBe("4314902");
  });
});

describe("busca de código fiscal (A8)", () => {
  it("só usuário com papel de escrita; sem sessão é 401 e leitura é 403", async () => {
    await comoUsuario(null);
    expect((await chamar("ncm", "1234")).status).toBe(401);
    await comoUsuario("LEITURA");
    expect((await chamar("ncm", "1234")).status).toBe(403);
  });

  it("tipo desconhecido é recusado", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await chamar("cep", "1234")).status).toBe(404);
  });

  it("com a reforma desligada (sem URL), responde 503 com a mensagem do contrato", async () => {
    await comoUsuario("FINANCEIRO");
    const antes = await prisma.company.findFirstOrThrow({ select: { id: true, reformaAtiva: true, calculadoraUrl: true, calculadoraSnUrl: true } });
    await prisma.company.updateMany({ data: { calculadoraUrl: "", calculadoraSnUrl: "" } });
    delete process.env.CALCULADORA_URL;
    delete process.env.CALCULADORA_SN_URL;
    try {
      const r = await chamar("ncm", "12345678");
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ erro: "Calculadora da reforma indisponível: digite o código." });
    } finally {
      await prisma.company.update({ where: { id: antes.id }, data: { calculadoraUrl: antes.calculadoraUrl, calculadoraSnUrl: antes.calculadoraSnUrl } });
    }
  });

  it("com a reforma desligada mas URL preenchida, responde 503 sem consultar a calculadora", async () => {
    await comoUsuario("FINANCEIRO");
    const antes = await prisma.company.findFirstOrThrow({ select: { id: true, reformaAtiva: true } });
    await prisma.company.updateMany({ data: { reformaAtiva: false, calculadoraUrl: "http://calc:8080/api" } });
    delete process.env.CALCULADORA_URL;
    delete process.env.CALCULADORA_SN_URL;
    try {
      const r = await chamar("ncm", "12345678");
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ erro: "Calculadora da reforma indisponível: digite o código." });
    } finally {
      await prisma.company.update({ where: { id: antes.id }, data: { reformaAtiva: antes.reformaAtiva } });
    }
  });
});
