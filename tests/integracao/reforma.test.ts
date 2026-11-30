// fiscal-reforma (dev-1): núcleo — calcularDocumento grava o resultado por linha, os totais no
// documento e o histórico, com a calculadora simulada por fetch; e o caminho NAO_CALCULADO.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import { calcularDocumento } from "@/lib/fiscal/reforma";
import { salvarNominais, salvarEfetivas } from "@/lib/fiscal/aliquotas";
import { comoUsuario } from "./sessao";

const fixture = (nome: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, "..", "fixtures", "calculadora", nome), "utf8"));

function fetchDe(corpo: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(corpo), { status: 200 })) as typeof fetch;
}

async function prepararDocumento() {
  // Cada teste cria o mesmo cenário: limpa o anterior antes de recriar.
  await prisma.document.deleteMany({ where: { number: { startsWith: "REF-" } } });
  await prisma.item.deleteMany({ where: { code: { startsWith: "REF-" } } });
  await prisma.contact.deleteMany({ where: { name: "Cliente reforma" } });
  await salvarNominais({ ano: 2027, cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 });
  await prisma.company.update({
    where: { id: "empresa" },
    data: { reformaAtiva: true, reformaRegime: "REGULAR", municipioIbge: "4314902", calculadoraUrl: "http://calc:8080/api" },
  });
  const item = await prisma.item.create({
    data: { code: "REF-1", name: "Serviço de construção", nbs: "122011200", cstIbsCbs: "200", cClassTrib: "200028" },
  });
  const contato = await prisma.contact.create({
    data: { name: "Cliente reforma", isCustomer: true, municipioIbge: "4314902" },
  });
  const documento = await prisma.document.create({
    data: {
      type: "INVOICE",
      number: "REF-1",
      contactId: contato.id,
      issueDate: new Date("2027-03-10T12:00:00Z"),
      status: "DRAFT",
      subtotal: 120000,
      total: 120000,
      amountDue: 120000,
      lines: {
        create: [
          { position: 1, description: "Obra", itemId: item.id, lineAmount: 120000 },
          { position: 2, description: "Linha sem classificação", lineAmount: 5000 },
        ],
      },
    },
    include: { lines: true },
  });
  return documento;
}

afterAll(async () => {
  // Os outros arquivos esperam a empresa como veio do seed: volta o estado padrão da reforma.
  await prisma.company.update({
    where: { id: "empresa" },
    data: { reformaAtiva: false, reformaRegime: "REGULAR", reformaContabilizar: false, municipioIbge: "", calculadoraUrl: "", calculadoraSnUrl: "" },
  });
  await prisma.item.deleteMany({ where: { code: { startsWith: "REF-" } } });
  await prisma.document.deleteMany({ where: { number: { startsWith: "REF-" } } });
  await prisma.contact.deleteMany({ where: { name: "Cliente reforma" } });
  await prisma.aliquotaNominal.deleteMany({ where: { ano: { gt: 2026 } } });
  await prisma.history.deleteMany({});
  await prisma.$disconnect();
});

describe("fiscal-reforma: calcularDocumento", () => {
  beforeEach(async () => {
    await comoUsuario("ADMIN");
    await prisma.history.deleteMany({});
  });

  it("fatura com 1 item classificado e 1 sem → PARCIAL, totais gravados e total inalterado (A2)", async () => {
    const documento = await prepararDocumento();
    const r = await calcularDocumento(documento.id, { fetch: fetchDe(fixture("regular-exemplo-oficial.json")), agora: new Date("2027-03-10T15:00:00Z") });
    expect(r.estado).toBe("SIMULADO");
    const d = await prisma.document.findUniqueOrThrow({
      where: { id: documento.id },
      include: { lines: { orderBy: { position: "asc" } } },
    });
    expect(d.reformaEstado).toBe("SIMULADO");
    expect(d.reformaCBS).toBe(4224);
    expect(d.reformaIBS).toBe(48);
    expect(d.reformaIS).toBe(0);
    expect(d.reformaVersao).toBe("desconhecida");
    expect(d.reformaEm).toEqual(new Date("2027-03-10T15:00:00Z"));
    expect(d.subtotal).toBe(120000);
    expect(d.taxTotal).toBe(0);
    expect(d.total).toBe(120000);
    expect(d.amountDue).toBe(120000);
    const [l1, l2] = d.lines;
    expect(l1.reformaEstado).toBe("CALCULO_SIMULADO");
    expect(l1.vCBS).toBe(4224);
    expect(l1.vIBS).toBe(48);
    expect(l1.vIS).toBe(0);
    expect(JSON.parse(l1.reformaTrib).IBSCBS.gIBSCBS.gCBS.vCBS).toBe("42.24");
    expect(l1.reformaErro).toBe("");
    expect(l2.reformaEstado).toBe("SEM_CLASSIFICACAO");
    expect(l2.vCBS).toBe(0);
    expect(l2.reformaTrib).toBe("");
    const historico = await prisma.history.findFirstOrThrow({ where: { documentId: documento.id, action: "Tributos da reforma calculados" } });
    expect(historico.userName).toBe("Ana Beatriz Souza");
  });

  it("quando o cálculo não traz versão, consulta versaoCalculadora (regular-versao.json → '1.7.2') e mantém 'desconhecida' se falhar", async () => {
    const documento = await prepararDocumento();
    const fetchComVersao = (async (url: string | URL) => {
      if (String(url).endsWith("/versao")) {
        return new Response(JSON.stringify(fixture("regular-versao.json")), { status: 200 });
      }
      return new Response(JSON.stringify(fixture("regular-exemplo-oficial.json")), { status: 200 });
    }) as typeof fetch;

    await calcularDocumento(documento.id, { fetch: fetchComVersao, agora: new Date("2027-03-10T15:00:00Z") });
    const d1 = await prisma.document.findUniqueOrThrow({ where: { id: documento.id } });
    expect(d1.reformaVersao).toBe("1.7.2");
    const hist1 = await prisma.history.findFirstOrThrow({
      where: { documentId: documento.id, action: "Tributos da reforma calculados" },
      orderBy: { at: "desc" },
    });
    expect(hist1.detail).toContain("versão 1.7.2");

    const fetchVersaoFalha = (async (url: string | URL) => {
      if (String(url).endsWith("/versao")) {
        return new Response("erro", { status: 500 });
      }
      return new Response(JSON.stringify(fixture("regular-exemplo-oficial.json")), { status: 200 });
    }) as typeof fetch;

    await calcularDocumento(documento.id, { fetch: fetchVersaoFalha, agora: new Date("2027-03-10T15:00:00Z") });
    const d2 = await prisma.document.findUniqueOrThrow({ where: { id: documento.id } });
    expect(d2.reformaVersao).toBe("desconhecida");
  });

  it("item com INCONSISTENCIA_ENTRADA → PARCIAL, com o erro gravado na linha", async () => {
    const documento = await prepararDocumento();
    // As duas linhas vão para a calculadora; a 2ª volta com erro de entrada.
    await prisma.documentLine.update({
      where: { id: documento.lines[1].id },
      data: { itemId: documento.lines[0].itemId, description: "Obra complementar", lineAmount: 60000 },
    });
    const resposta = fixture("regular-exemplo-oficial.json");
    resposta.objetos[0].estadoItem = "CALCULADO";
    resposta.objetos[1] = { nObj: 2, estadoItem: "INCONSISTENCIA_ENTRADA", erros: [{ detail: "CST incompatível com o cClassTrib" }], tribCalc: null };
    const r = await calcularDocumento(documento.id, { fetch: fetchDe(resposta), agora: new Date("2027-03-10T15:00:00Z") });
    expect(r.estado).toBe("PARCIAL");
    const d = await prisma.document.findUniqueOrThrow({ where: { id: documento.id }, include: { lines: { orderBy: { position: "asc" } } } });
    expect(d.reformaEstado).toBe("PARCIAL");
    expect(d.reformaCBS).toBe(4224);
    expect(d.lines[0].reformaEstado).toBe("CALCULADO");
    expect(d.lines[1].reformaEstado).toBe("INCONSISTENCIA_ENTRADA");
    expect(d.lines[1].reformaErro).toBe("CST incompatível com o cClassTrib");
    expect(d.lines[1].vCBS).toBe(0);
  });

  it("calculadora fora → NAO_CALCULADO com o aviso exato, sem lançar (A3)", async () => {
    const documento = await prepararDocumento();
    const fora = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const r = await calcularDocumento(documento.id, { fetch: fora });
    expect(r).toEqual({ estado: "NAO_CALCULADO", aviso: "Tributos da reforma não calculados: a calculadora está fora do ar." });
    const d = await prisma.document.findUniqueOrThrow({ where: { id: documento.id } });
    expect(d.reformaEstado).toBe("NAO_CALCULADO");
    expect(d.reformaCBS).toBe(0);
    expect(d.total).toBe(120000);
    await prisma.history.findFirstOrThrow({ where: { documentId: documento.id, action: "Tributos da reforma não calculados" } });
  });

  it("pré-condições: reforma desligada e tipo sem cálculo", async () => {
    const documento = await prepararDocumento();
    await prisma.company.update({ where: { id: "empresa" }, data: { reformaAtiva: false } });
    await expect(calcularDocumento(documento.id, { fetch: fetchDe({}) })).rejects.toThrow("O cálculo da reforma está desligado.");
    await prisma.company.update({ where: { id: "empresa" }, data: { reformaAtiva: true } });
    await prisma.document.update({ where: { id: documento.id }, data: { type: "QUOTE" } });
    await expect(calcularDocumento(documento.id, { fetch: fetchDe({}) })).rejects.toThrow("Este tipo de documento não tem cálculo da reforma.");
  });

  it("sem município IBGE válido → mensagem pedindo o cadastro", async () => {
    const documento = await prepararDocumento();
    await prisma.contact.update({ where: { id: documento.contactId }, data: { municipioIbge: "" } });
    await prisma.company.update({ where: { id: "empresa" }, data: { municipioIbge: "" } });
    await expect(calcularDocumento(documento.id, { fetch: fetchDe({}) })).rejects.toThrow("Informe o município IBGE da empresa ou do contato.");
  });

  it("sem alíquotas nominais de 2027 → mensagem pedindo o cadastro", async () => {
    const documento = await prepararDocumento();
    await prisma.aliquotaNominal.deleteMany({ where: { ano: 2027 } });
    await expect(calcularDocumento(documento.id, { fetch: fetchDe({}) })).rejects.toThrow(
      "Cadastre as alíquotas nominais de 2027 em Configurações › Impostos › Reforma tributária.",
    );
  });

  it("Simples: usa as efetivas da competência e grava CALCULADO", async () => {
    const documento = await prepararDocumento();
    await prisma.company.update({ where: { id: "empresa" }, data: { reformaRegime: "SIMPLES", calculadoraSnUrl: "http://calc:8082/api" } });
    await prisma.item.update({ where: { id: documento.lines[0].itemId! }, data: { ncm: "22030000", nbs: "", cAtivSN: "01" } });
    // Só a linha classificada vai para a calculadora; a sem classificação daria PARCIAL (A2).
    await prisma.documentLine.delete({ where: { id: documento.lines[1].id } });
    await salvarEfetivas({ competencia: "2027-03", pCBSSN: 1.5, pIBSSN: 1.0 });
    const r = await calcularDocumento(documento.id, { fetch: fetchDe(fixture("simples-resposta.json")), agora: new Date("2027-03-10T15:00:00Z") });
    expect(r.estado).toBe("CALCULADO");
    const d = await prisma.document.findUniqueOrThrow({ where: { id: documento.id } });
    expect(d.reformaEstado).toBe("CALCULADO");
    expect(d.reformaCBS).toBe(150);
    expect(d.reformaIBS).toBe(100);
    await prisma.aliquotaSimples.deleteMany({ where: { competencia: "2027-03" } });
  });

  it("Simples: documento só de serviço (NBS sem NCM) → NAO_CALCULADO com aviso R2 sem chamar a calculadora", async () => {
    const documento = await prepararDocumento();
    await prisma.company.update({ where: { id: "empresa" }, data: { reformaRegime: "SIMPLES", calculadoraSnUrl: "http://calc:8082/api" } });
    await prisma.item.update({ where: { id: documento.lines[0].itemId! }, data: { cAtivSN: "01" } });
    let chamou = false;
    const fetchEspiao = (async () => {
      chamou = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const r = await calcularDocumento(documento.id, { fetch: fetchEspiao, agora: new Date("2027-03-10T15:00:00Z") });
    expect(chamou).toBe(false);
    expect(r).toEqual({ estado: "NAO_CALCULADO", aviso: "Tributos da reforma não calculados: a calculadora está fora do ar." });
    const d = await prisma.document.findUniqueOrThrow({ where: { id: documento.id } });
    expect(d.reformaEstado).toBe("NAO_CALCULADO");
    await prisma.history.findFirstOrThrow({ where: { documentId: documento.id, action: "Tributos da reforma não calculados" } });
  });
});

describe("fiscal-reforma: alíquotas (validações)", () => {
  beforeEach(async () => {
    await comoUsuario("ADMIN");
  });

  it("percentual fora de 0..100, ano fora de 2026..2099 e competência fora de AAAA-MM", async () => {
    await expect(salvarNominais({ ano: 2027, cbs: 101, ibsUf: 0, ibsMun: 0 })).rejects.toThrow("Alíquota inválida.");
    await expect(salvarNominais({ ano: 2025, cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 })).rejects.toThrow("Ano inválido.");
    await expect(salvarEfetivas({ competencia: "2027-13", pCBSSN: 1, pIBSSN: 1 })).rejects.toThrow("Competência inválida (AAAA-MM).");
    await salvarNominais({ ano: 2027, cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 });
    const a = await prisma.aliquotaNominal.findUniqueOrThrow({ where: { ano: 2027 } });
    expect(a.cbs).toBe(8.8);
  });
});
