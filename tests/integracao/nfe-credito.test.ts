// Spec 13 (Z4): conta a pagar da NF-e com assinatura conferida e crédito de ICMS, PIS e COFINS numa
// conta de ativo (criada quando falta, sem repetir). Certificado de teste gerado no próprio teste.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { changeStatus, saveDocument } from "@/lib/servicos/documentos";
import { criarContaDaNFe, garantirCreditoDeImpostos, previaDoArquivo } from "@/lib/servicos/compras";
import { enviarParaCaixa } from "@/lib/servicos/documentos-recebidos";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";
import { gerarCadeiaDeTeste } from "../fixtures/certificado";
import { assinarNFe, assinarProtocolo } from "../fixtures/nfe-assinada";
import { comProtocolo, NFE_COM_IMPOSTOS, NFE_MIL_TRES_DUPLICATAS } from "../fixtures/nfe";

const pastaArquivos = mkdtempSync(path.join(tmpdir(), "prumo-nfe-credito-"));
// cadeia de teste (raiz → AC → emitente), passada em `confianca`; sem ela vale a ICP-Brasil
const cadeia = gerarCadeiaDeTeste();
const cert = cadeia.emitente;
const confianca = cadeia.confianca;
const CHAVE = "35261111222333000181550010000043211123456781";
// M1: certificado de teste com o CNPJ da SEFAZ-SP (autorizadora), na raiz de teste
const sefazSp = gerarCadeiaDeTeste({ cn: "SECRETARIA DA FAZENDA E PLANEJAMENTO:46377222000129" });
const comSefaz = { raizes: [...confianca.raizes, ...sefazSp.confianca.raizes], intermediarias: [...confianca.intermediarias, ...sefazSp.confianca.intermediarias] };
const CONSULTA = "https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=";

beforeAll(async () => {
  process.env.STORAGE_DIR = pastaArquivos;
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  delete process.env.STORAGE_DIR;
  rmSync(pastaArquivos, { recursive: true, force: true });
  await prisma.$disconnect();
});

const naCaixa = async (xml: string, nome = "nfe-4321.xml") => (await enviarParaCaixa([{ nome, bytes: new TextEncoder().encode(xml) }]))[0].id;
/** A mesma nota entra em vários testes: solta a chave das contas anteriores. */
const liberarChave = () => prisma.document.updateMany({ where: { nfeKey: CHAVE }, data: { nfeKey: null } });
const conta = (id: string) => prisma.document.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } });

async function aliquotaComCredito() {
  return prisma.taxRate.create({
    data: {
      name: "Compras com crédito de ICMS, PIS e COFINS (teste)",
      kind: "PURCHASES",
      components: { create: [{ name: "ICMS a recuperar", rate: 12 }, { name: "PIS a recuperar", rate: 1.65 }, { name: "COFINS a recuperar", rate: 7.6 }] },
    },
  });
}

type Credito = Awaited<ReturnType<typeof garantirCreditoDeImpostos>>;
type Linha = { accountId: string | null; taxRateId: string | null; lineAmount?: number; debit?: number; credit?: number };
/** Crédito de um imposto: linhas em 1.1.20 com a alíquota técnica daquele imposto. */
const doImposto = (linhas: Linha[], cr: Credito, imposto: "ICMS" | "PIS" | "COFINS" | "IPI") =>
  linhas.filter((l) => l.accountId === cr.conta && l.taxRateId === cr.aliquotas[imposto]).reduce((s, l) => s + (l.lineAmount ?? (l.debit ?? 0) - (l.credit ?? 0)), 0);

describe("B5: crédito de impostos em 1.1.20 (Impostos a recuperar) [X11]", () => {
  it("alíquotas técnicas por imposto criadas uma vez; sem migração de contas antigas (S5: não há dado real)", async () => {
    // S5: uma conta com chave CREDITO_* (só existiu na primeira versão desta branch, nunca integrada) não é tocada
    const qualquer = await prisma.account.create({ data: { code: "1.1.29.98", name: "Conta com chave antiga", type: "CURRENT_ASSET", systemKey: "CREDITO_ICMS" } });
    try {
      const cr = await garantirCreditoDeImpostos();
      expect(await garantirCreditoDeImpostos()).toEqual(cr);
      expect(cr.conta).toBe((await prisma.account.findFirstOrThrow({ where: { systemKey: "TAX_RECOVERABLE" } })).id);
      const tecnicas = await prisma.taxRate.findMany({ where: { systemKey: { startsWith: "CREDITO_NFE_" } }, include: { components: true }, orderBy: { systemKey: "asc" } });
      expect(tecnicas.map((t) => [t.systemKey, t.kind, t.components.map((c) => c.name)])).toEqual([
        ["CREDITO_NFE_COFINS", "PURCHASES", ["COFINS a recuperar"]],
        ["CREDITO_NFE_ICMS", "PURCHASES", ["ICMS a recuperar"]],
        ["CREDITO_NFE_IPI", "PURCHASES", ["IPI a recuperar"]],
        ["CREDITO_NFE_PIS", "PURCHASES", ["PIS a recuperar"]],
      ]);
      expect(await prisma.account.findUnique({ where: { id: qualquer.id } })).toMatchObject({ code: "1.1.29.98", systemKey: "CREDITO_ICMS" });
    } finally {
      await prisma.account.deleteMany({ where: { id: qualquer.id } });
    }
  });
});

describe("conta a pagar da NF-e com crédito de impostos [X11]", () => {
  it("alíquota com crédito: o imposto recuperável vai para 1.1.20, separado por imposto, não para a despesa", async () => {
    await liberarChave();
    const aliquota = await aliquotaComCredito();
    const [id] = await criarContaDaNFe(await naCaixa(assinarNFe(NFE_COM_IMPOSTOS, cert)), { taxRateId: aliquota.id, confianca });
    const cr = await garantirCreditoDeImpostos();
    const c = await conta(id);
    expect(c.total).toBe(41_500);
    // S3/S7: PIS e COFINS do comprador (1,65% e 7,6% sobre o custo de aquisição do item), não os da nota
    expect([doImposto(c.lines, cr, "ICMS"), doImposto(c.lines, cr, "PIS"), doImposto(c.lines, cr, "COFINS")]).toEqual([4_560, 609, 2_807]);
    const despesa = c.lines.filter((l) => l.accountId !== cr.conta);
    expect(despesa.reduce((s, l) => s + l.lineAmount, 0)).toBe(41_500 - 7_976);

    await changeStatus(id, "approve", "Teste");
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "BILL", sourceId: id, status: "POSTED" }, include: { lines: true } });
    expect([doImposto(j.lines, cr, "ICMS"), doImposto(j.lines, cr, "PIS"), doImposto(j.lines, cr, "COFINS")]).toEqual([4_560, 609, 2_807]);
    const ap = (await prisma.account.findFirstOrThrow({ where: { systemKey: "AP" } })).id;
    expect(j.lines.filter((l) => l.accountId === ap).reduce((s, l) => s + l.debit - l.credit, 0)).toBe(-41_500);
    const outrasDespesas = j.lines.filter((l) => l.accountId !== ap && l.accountId !== cr.conta);
    expect(outrasDespesas.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(33_524);

    const historico = await prisma.history.findMany({ where: { documentId: id }, select: { action: true, detail: true } });
    expect(historico).toEqual(expect.arrayContaining([{ action: "Assinatura digital conferida", detail: expect.stringContaining("EMPRESA FICTICIA DE TESTE LTDA") }]));
    expect(historico.find((h) => h.action === "Crédito de impostos")?.detail).toBe("ICMS R$ 45,60 · PIS R$ 6,09 · COFINS R$ 28,07 pela alíquota Compras com crédito de ICMS, PIS e COFINS (teste)");
  });

  it("S3: empresa no regime cumulativo não credita PIS nem COFINS; o regime é gravado nas configurações financeiras", async () => {
    await liberarChave();
    const { salvarFinanceiro } = await import("@/app/acoes/configuracoes");
    const empresa = await prisma.company.findFirstOrThrow();
    expect(empresa.pisCofinsRegime).toBe("NAO_CUMULATIVO");
    await comoUsuario("ADMIN");
    const campos = { fiscalYearStart: empresa.fiscalYearStart, timezone: empresa.timezone, reportBasis: empresa.reportBasis, pisCofinsRegime: "CUMULATIVO" };
    expect((await salvarFinanceiro(undefined, form(campos)))?.ok).toBeTruthy();
    await comoUsuario("FINANCEIRO");
    try {
      const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS), { taxRateId: (await aliquotaComCredito()).id });
      const cr = await garantirCreditoDeImpostos();
      const c = await conta(id);
      expect([doImposto(c.lines, cr, "ICMS"), doImposto(c.lines, cr, "PIS"), doImposto(c.lines, cr, "COFINS")]).toEqual([4_560, 0, 0]);
    } finally {
      await prisma.company.update({ where: { id: empresa.id }, data: { pisCofinsRegime: "NAO_CUMULATIVO" } });
    }
  });

  it("sem escolher: segue a alíquota da conta contábil (6.1.99 é sem crédito); escolher nenhuma também não credita", async () => {
    await liberarChave();
    const [padrao] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS));
    const c = await conta(padrao);
    expect(c.total).toBe(41_500);
    const cr = await garantirCreditoDeImpostos();
    expect(c.lines.some((l) => l.accountId === cr.conta)).toBe(false);

    await liberarChave();
    const cmv = await prisma.account.findUniqueOrThrow({ where: { code: "5.1.01" }, include: { taxRate: { include: { components: true } } } });
    expect(cmv.taxRate?.components.map((x) => x.name)).toEqual(["ICMS a recuperar"]);
    // fornecedor da nota (achado pelo CNPJ: pode ser um contato que outro arquivo de teste criou)
    const f = await prisma.contact.findUniqueOrThrow({ where: { id: c.contactId } });
    // a última conta usada com o fornecedor é a do CMV, cuja alíquota padrão credita o ICMS
    await prisma.documentLine.updateMany({ where: { documentId: padrao }, data: { accountId: cmv.id } });
    const [doCmv] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS), { contactId: f.id });
    const d = await conta(doCmv);
    expect(doImposto(d.lines, cr, "ICMS")).toBe(4_560);
    expect(doImposto(d.lines, cr, "PIS") + doImposto(d.lines, cr, "COFINS")).toBe(0);
    // as linhas de crédito (1.1.20) não viram a "última conta do fornecedor" da próxima nota
    await liberarChave();
    const [depois] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS), { contactId: f.id });
    expect((await conta(depois)).lines.filter((l) => l.accountId !== cr.conta).every((l) => l.accountId === cmv.id)).toBe(true);

    await liberarChave();
    const [nenhuma] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS), { contactId: f.id, taxRateId: null });
    expect((await conta(nenhuma)).lines.some((l) => l.accountId === cr.conta)).toBe(false);
  });

  it("uma conta por parcela: o crédito é rateado e cada parcela fecha com a duplicata", async () => {
    await liberarChave();
    const aliquota = await aliquotaComCredito();
    const ids = await criarContaDaNFe(await naCaixa(assinarNFe(NFE_COM_IMPOSTOS, cert)), { porParcela: true, taxRateId: aliquota.id, confianca });
    const cr = await garantirCreditoDeImpostos();
    const parcelas = await Promise.all(ids.map(conta));
    expect(parcelas.map((p) => p.total)).toEqual([20_750, 20_750]);
    const linhas = parcelas.flatMap((p) => p.lines);
    expect([doImposto(linhas, cr, "ICMS"), doImposto(linhas, cr, "PIS"), doImposto(linhas, cr, "COFINS")]).toEqual([4_560, 609, 2_807]);
  });

  it("N3: duplicatas que não somam o vNF ganham a conta de entrada/à vista; o crédito é rateado sobre o vNF e entra inteiro (vNF 1.000, ICMS 120, 3 × 50)", async () => {
    await liberarChave();
    const cr = await garantirCreditoDeImpostos();
    const soIcms = (await prisma.account.findUniqueOrThrow({ where: { code: "5.1.01" } })).taxRateId!;
    const ids = await criarContaDaNFe(await naCaixa(NFE_MIL_TRES_DUPLICATAS, "mil.xml"), { porParcela: true, taxRateId: soIcms });
    const parcelas = (await Promise.all(ids.map(conta))).sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
    // à vista: vNF − soma das duplicatas = 1.000 − 150 = 850, vencendo na emissão
    expect(parcelas.map((p) => [p.total, p.dueDate?.toISOString().slice(0, 10)])).toEqual([
      [85_000, "2026-11-05"],
      [5_000, "2026-12-05"],
      [5_000, "2027-01-05"],
      [5_000, "2027-02-05"],
    ]);
    expect(parcelas[0].reference).toBe("Entrada/à vista da NF-e 4321 série 1");
    expect(parcelas.reduce((s, p) => s + p.total, 0)).toBe(100_000);
    expect(parcelas.map((p) => doImposto(p.lines, cr, "ICMS"))).toEqual([10_200, 600, 600, 600]);
    expect(parcelas.reduce((s, p) => s + doImposto(p.lines, cr, "ICMS"), 0)).toBe(12_000);
    for (const p of parcelas) expect(p.lines.every((l) => l.lineAmount >= 0), p.number).toBe(true);

    // ICMS, PIS e COFINS: o crédito também entra inteiro, sem linha negativa
    await liberarChave();
    const tres = await criarContaDaNFe(await naCaixa(NFE_MIL_TRES_DUPLICATAS, "mil-2.xml"), { porParcela: true, taxRateId: (await aliquotaComCredito()).id });
    const outras = await Promise.all(tres.map(conta));
    expect(outras.reduce((s, p) => s + p.total, 0)).toBe(100_000);
    const linhas = outras.flatMap((p) => p.lines);
    // base de PIS/COFINS (S3/S7): 1.000 − 120 de ICMS = 880 → PIS 14,52 e COFINS 66,88; crédito da nota = 201,40
    expect([doImposto(linhas, cr, "ICMS"), doImposto(linhas, cr, "PIS"), doImposto(linhas, cr, "COFINS")]).toEqual([12_000, 1_452, 6_688]);
    for (const p of outras) expect(p.lines.every((l) => l.lineAmount >= 0), p.number).toBe(true);
    // aprovadas, a soma do crédito em 1.1.20 é o crédito da nota (201,40) e a soma das contas é o vNF
    for (const p of outras) await changeStatus(p.id, "approve", "Teste");
    const lancamentos = await prisma.journalLine.findMany({ where: { journal: { sourceType: "BILL", sourceId: { in: tres }, status: "POSTED" } } });
    expect(lancamentos.filter((l) => l.accountId === cr.conta).reduce((s, l) => s + l.debit - l.credit, 0)).toBe(20_140);
    const ap = (await prisma.account.findFirstOrThrow({ where: { systemKey: "AP" } })).id;
    expect(lancamentos.filter((l) => l.accountId === ap).reduce((s, l) => s + l.credit - l.debit, 0)).toBe(100_000);
    // o histórico de cada conta mostra o crédito dela e o da nota inteira
    const entrada = outras.find((p) => p.reference.startsWith("Entrada/à vista"))!;
    const historico = await prisma.history.findFirstOrThrow({ where: { documentId: entrada.id, action: "Crédito de impostos" } });
    expect(historico.detail).toMatch(/^Nesta conta: ICMS R\$ [\d.,]+ · PIS R\$ [\d.,]+ · COFINS R\$ [\d.,]+; na nota: ICMS R\$ 120,00 · PIS R\$ 14,52 · COFINS R\$ 66,88 pela alíquota /);
  });

  it("D1: a criação usa a alíquota mostrada na prévia, mesmo trocando o fornecedor", async () => {
    await liberarChave();
    const { criarContaDaNFeAcao } = await import("@/app/acoes/compras");
    const cr = await garantirCreditoDeImpostos();
    const arquivo = await naCaixa(NFE_COM_IMPOSTOS, "d1.xml");
    const previa = await previaDoArquivo(arquivo);
    const mostrouCredito = !!previa.aliquota?.creditos.length;
    // outro fornecedor, cuja última conta tem a alíquota oposta à mostrada
    const outro = await prisma.contact.create({ data: { name: `Outro fornecedor D1 ${Date.now()}`, isSupplier: true } });
    const contaDoOutro = await prisma.account.findUniqueOrThrow({ where: { code: mostrouCredito ? "6.1.99" : "5.1.01" } });
    await saveDocument({ type: "BILL", contactId: outro.id, issueDate: new Date("2026-10-01T12:00:00Z"), dueDate: new Date("2026-10-31T12:00:00Z"), taxMode: "NONE", lines: [{ description: "Antes", quantity: 1, unitPrice: 100, accountId: contaDoOutro.id }] }, "draft", "Teste");

    const destino = await destinoDoRedirect(criarContaDaNFeAcao(undefined, form({ id: arquivo, contactId: outro.id, taxRateId: "", taxRateIdMostrada: previa.aliquota?.id ?? "nenhuma" })));
    const id = destino.split("/").pop()!;
    expect((await conta(id)).lines.some((l) => l.accountId === cr.conta)).toBe(mostrouCredito);
  });

  it("alíquota que não é de compra é recusada", async () => {
    await liberarChave();
    const venda = await prisma.taxRate.findFirstOrThrow({ where: { kind: "SALES" } });
    await expect(criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS), { taxRateId: venda.id })).rejects.toThrow("Escolha uma alíquota de compra");
  });
});

describe("assinatura na conta a pagar da NF-e [X11]", () => {
  it("sem assinatura: aceita com aviso na prévia e no histórico", async () => {
    await liberarChave();
    const arquivo = await naCaixa(NFE_COM_IMPOSTOS);
    const previa = await previaDoArquivo(arquivo);
    expect(previa.avisos).toEqual([
      "NF-e sem assinatura digital: o XML não prova que a nota veio do emitente. Confira a chave no portal da SEFAZ antes de pagar.",
      "NF-e sem o protocolo de autorização da SEFAZ (nfeProc com cStat 100): não há prova de que a SEFAZ autorizou a nota com o certificado válido na emissão. Confira a chave no portal da SEFAZ antes de pagar.",
    ]);
    expect(previa.consultaPublica).toEqual({ chave: CHAVE, url: CONSULTA });
    const [id] = await criarContaDaNFe(arquivo);
    expect((await prisma.history.findFirstOrThrow({ where: { documentId: id, action: "Conferir na Consulta Pública da NF-e" } })).detail).toBe(`Chave ${CHAVE} · ${CONSULTA}`);
    const h = await prisma.history.findFirstOrThrow({ where: { documentId: id, action: "NF-e sem assinatura digital" } });
    expect(h.detail).toContain("Confira a chave no portal da SEFAZ");
    expect(await prisma.history.count({ where: { documentId: id, action: "NF-e sem protocolo de autorização" } })).toBe(1);
  });

  it("assinada por certificado da cadeia e protocolo assinado por autorizadora: prévia sem aviso; histórico com a raiz, o protocolo e a Consulta Pública", async () => {
    await liberarChave();
    const arquivo = await naCaixa(assinarProtocolo(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS, cert)), sefazSp.emitente));
    const previa = await previaDoArquivo(arquivo, { confianca: comSefaz });
    expect(previa.avisos).toEqual([]);
    expect(previa.consultaPublica).toEqual({ chave: CHAVE, url: CONSULTA });
    expect(previa.nota.assinatura).toMatchObject({ situacao: "VALIDA", algoritmo: "SHA-1", raiz: "AC Raiz de Teste (fictícia)" });
    const [id] = await criarContaDaNFe(arquivo, { confianca: comSefaz });
    const historico = await prisma.history.findMany({ where: { documentId: id }, select: { action: true, detail: true } });
    expect(historico).toEqual(
      expect.arrayContaining([
        { action: "Assinatura digital conferida", detail: expect.stringContaining("cadeia até AC Raiz de Teste (fictícia)") },
        { action: "Protocolo assinado pela autorizadora (CNPJ base 46377222)", detail: "Protocolo 135260000004321 (cStat 100: Autorizado o uso da NF-e) · Secretaria da Fazenda e Planejamento de São Paulo" },
        { action: "Conferir na Consulta Pública da NF-e", detail: `Chave ${CHAVE} · ${CONSULTA}` },
      ]),
    );
    expect(historico.find((h) => h.action === "Autorizada pela SEFAZ")).toBeUndefined();
  });

  it("M1a: protocolo sem assinatura da SEFAZ: prévia com aviso e Consulta Pública; histórico sem “Autorizada pela SEFAZ”", async () => {
    await liberarChave();
    const arquivo = await naCaixa(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS, cert)), "m1a.xml");
    const previa = await previaDoArquivo(arquivo, { confianca });
    expect(previa.avisos).toEqual(["Protocolo informado no arquivo, sem assinatura da SEFAZ: o XML não prova que a SEFAZ autorizou a nota. Confira a chave na Consulta Pública do Portal Nacional da NF-e antes de pagar."]);
    expect(previa.consultaPublica).toEqual({ chave: CHAVE, url: CONSULTA });
    const [id] = await criarContaDaNFe(arquivo, { confianca });
    const historico = await prisma.history.findMany({ where: { documentId: id }, select: { action: true, detail: true } });
    expect(historico).toEqual(
      expect.arrayContaining([
        { action: "Protocolo informado no arquivo, sem assinatura da SEFAZ", detail: "Protocolo 135260000004321 (cStat 100: Autorizado o uso da NF-e). Protocolo informado no arquivo, sem assinatura da SEFAZ: o XML não prova que a SEFAZ autorizou a nota. Confira a chave na Consulta Pública do Portal Nacional da NF-e antes de pagar." },
        { action: "Conferir na Consulta Pública da NF-e", detail: `Chave ${CHAVE} · ${CONSULTA}` },
      ]),
    );
    expect(historico.some((h) => h.action.startsWith("Protocolo assinado pela autorizadora"))).toBe(false);
  });

  it("assinada fora da cadeia confiável: recusada e o arquivo fica na caixa", async () => {
    await liberarChave();
    const arquivo = await naCaixa(comProtocolo(assinarNFe(NFE_COM_IMPOSTOS, cert)));
    await expect(previaDoArquivo(arquivo)).rejects.toThrow("não é de um certificado da ICP-Brasil");
    await expect(criarContaDaNFe(arquivo)).rejects.toThrow("não é de um certificado da ICP-Brasil");
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: arquivo } })).toMatchObject({ status: "INBOX" });
  });

  it("adulterada: recusada com mensagem clara e o arquivo fica na caixa", async () => {
    await liberarChave();
    const arquivo = await naCaixa(assinarNFe(NFE_COM_IMPOSTOS, cert).replace("<vUnCom>15.00</vUnCom>", "<vUnCom>16.00</vUnCom>"));
    await expect(previaDoArquivo(arquivo, { confianca })).rejects.toThrow("o conteúdo da nota foi alterado depois de assinado");
    await expect(criarContaDaNFe(arquivo, { confianca })).rejects.toThrow("A assinatura digital da NF-e não confere");
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: arquivo } })).toMatchObject({ status: "INBOX" });
  });
});

describe("M2: alíquotas técnicas do crédito da NF-e protegidas", () => {
  it("não são editadas nem arquivadas e ficam fora do seletor da tela da NF-e", async () => {
    const { salvarAliquota, arquivarAliquota } = await import("@/app/acoes/config");
    const { aliquotasDeCompra } = await import("@/lib/servicos/compras");
    const cr = await garantirCreditoDeImpostos();
    await comoUsuario("ADMIN");
    try {
      expect((await salvarAliquota(undefined, form({ id: cr.aliquotas.ICMS, name: "ICMS mexido", kind: "PURCHASES", components: "ICMS 12" })))?.error).toBe(
        "A alíquota técnica do crédito da NF-e não pode ser editada nem arquivada.",
      );
      expect((await arquivarAliquota(undefined, form({ id: cr.aliquotas.PIS })))?.error).toBe("A alíquota técnica do crédito da NF-e não pode ser editada nem arquivada.");
    } finally {
      await comoUsuario("FINANCEIRO");
    }
    const icms = await prisma.taxRate.findUniqueOrThrow({ where: { id: cr.aliquotas.ICMS }, include: { components: true } });
    expect(icms).toMatchObject({ name: "ICMS a recuperar (crédito da NF-e)", archived: false });
    expect(icms.components.map((c) => [c.name, c.rate])).toEqual([["ICMS a recuperar", 0]]);
    expect((await prisma.taxRate.findUniqueOrThrow({ where: { id: cr.aliquotas.PIS } })).archived).toBe(false);
    const oferecidas = (await aliquotasDeCompra()).map((a) => a.id);
    expect(oferecidas.some((id) => Object.values(cr.aliquotas).includes(id))).toBe(false);
  });
});

describe("S6: 1.1.20 só nas linhas de crédito da NF-e (servidor)", () => {
  it("linha comum em 1.1.20 e alíquota técnica em outra conta são recusadas", async () => {
    const cr = await garantirCreditoDeImpostos();
    const f = await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } });
    const despesa = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.99" } });
    const base = { type: "BILL" as const, contactId: f.id, issueDate: new Date("2026-11-05T12:00:00Z"), dueDate: new Date("2026-12-05T12:00:00Z"), taxMode: "INCLUSIVE" as const };
    await expect(saveDocument({ ...base, lines: [{ description: "Lançada à mão em 1.1.20", quantity: 1, unitPrice: 1_000, accountId: cr.conta }] }, "draft", "Teste")).rejects.toThrow(
      "A conta 1.1.20 (Impostos a recuperar) só recebe as linhas de crédito da NF-e.",
    );
    await expect(saveDocument({ ...base, lines: [{ description: "Alíquota técnica na despesa", quantity: 1, unitPrice: 1_000, accountId: despesa.id, taxRateId: cr.aliquotas.ICMS }] }, "draft", "Teste")).rejects.toThrow(
      "A alíquota do crédito da NF-e só vale na linha de crédito, na conta 1.1.20 (Impostos a recuperar).",
    );
  });
});

describe("N2: editar a conta a pagar da NF-e com crédito não dobra o crédito (servidor)", () => {
  it("trocar 6.1.99 → 5.1.01 puxando a alíquota da conta é recusado; as linhas de crédito ficam travadas", async () => {
    await liberarChave();
    const cr = await garantirCreditoDeImpostos();
    const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "n2.xml"), { taxRateId: (await aliquotaComCredito()).id });
    const c = await conta(id);
    const cmv = await prisma.account.findUniqueOrThrow({ where: { code: "5.1.01" } });
    const comoEditor = (mudar: (l: (typeof c.lines)[number]) => Record<string, unknown> | null) => ({
      id,
      type: "BILL" as const,
      contactId: c.contactId,
      issueDate: c.issueDate,
      dueDate: c.dueDate,
      taxMode: c.taxMode as "INCLUSIVE",
      reference: c.reference,
      lines: c.lines
        .map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, accountId: l.accountId, taxRateId: l.taxRateId ?? "", ...(mudar(l) ?? {}) }))
        .filter((l) => !("remover" in l)),
    });
    const despesa = c.lines.find((l) => l.accountId !== cr.conta)!;

    // o editor antigo trocava a conta e puxava a alíquota padrão da 5.1.01 (ICMS com crédito): crédito em dobro
    await expect(saveDocument(comoEditor((l) => (l.id === despesa.id ? { accountId: cmv.id, taxRateId: cmv.taxRateId } : null)), "draft", "Teste")).rejects.toThrow(
      "Esta conta a pagar já tem o crédito de impostos da NF-e: as linhas de despesa ficam sem alíquota com imposto, para o crédito não entrar em dobro.",
    );
    // linha de crédito: não sai nem troca de alíquota
    await expect(saveDocument(comoEditor((l) => (l.taxRateId === cr.aliquotas.PIS ? { remover: true } : null)), "draft", "Teste")).rejects.toThrow("As linhas de crédito da NF-e ficam travadas");
    await expect(saveDocument(comoEditor((l) => (l.taxRateId === cr.aliquotas.PIS ? { taxRateId: cr.aliquotas.ICMS } : null)), "draft", "Teste")).rejects.toThrow("As linhas de crédito da NF-e ficam travadas");

    // trocar só a conta da despesa (alíquota fica vazia, como o editor faz agora): salva, total e crédito iguais
    await saveDocument(comoEditor((l) => (l.id === despesa.id ? { accountId: cmv.id } : null)), "draft", "Teste");
    const depois = await conta(id);
    expect(depois.total).toBe(c.total);
    expect(depois.taxTotal).toBe(0);
    expect(depois.lines.filter((l) => l.accountId === cr.conta).map((l) => [l.taxRateId, l.lineAmount])).toEqual(c.lines.filter((l) => l.accountId === cr.conta).map((l) => [l.taxRateId, l.lineAmount]));
  });
});

describe("M1: protocolo não conferido no histórico", () => {
  it("nota sem assinatura com protocolo cStat 100 não vira 'Autorizada pela SEFAZ'", async () => {
    await liberarChave();
    const [id] = await criarContaDaNFe(await naCaixa(comProtocolo(NFE_COM_IMPOSTOS), "m1.xml"));
    const acoes = (await prisma.history.findMany({ where: { documentId: id }, select: { action: true } })).map((h) => h.action);
    expect(acoes).toContain("Protocolo da SEFAZ não conferido");
    expect(acoes).toContain("Conferir na Consulta Pública da NF-e");
    expect(acoes.some((a) => a.startsWith("Protocolo assinado pela autorizadora"))).toBe(false);
  });
});

describe("N4: “Sem impostos” não apaga o crédito da NF-e", () => {
  it("conta a pagar com linha de crédito (agora ou antes) não aceita o modo sem impostos", async () => {
    await liberarChave();
    const cr = await garantirCreditoDeImpostos();
    const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "n4.xml"), { taxRateId: (await aliquotaComCredito()).id });
    const c = await conta(id);
    const linhas = c.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, accountId: l.accountId, taxRateId: l.taxRateId ?? "" }));
    const base = { id, type: "BILL" as const, contactId: c.contactId, issueDate: c.issueDate, dueDate: c.dueDate, reference: c.reference };
    const mensagem = "A conta a pagar com crédito da NF-e fica com imposto incluso: “Sem impostos” apagaria o crédito.";
    await expect(saveDocument({ ...base, taxMode: "NONE", lines: linhas }, "draft", "Teste")).rejects.toThrow(mensagem);
    // mesmo tirando as linhas de crédito no mesmo envio: o documento tinha crédito antes
    await expect(saveDocument({ ...base, taxMode: "NONE", lines: linhas.filter((l) => l.accountId !== cr.conta) }, "draft", "Teste")).rejects.toThrow(mensagem);
    const depois = await conta(id);
    expect(depois.taxMode).toBe("INCLUSIVE");
    expect(depois.lines.filter((l) => l.accountId === cr.conta && l.taxRateId)).toHaveLength(3);
  });
});

describe("N5: copiar conta a pagar com crédito da NF-e", () => {
  it("para pedido de compra e para outra conta a pagar: sem linhas de crédito, total igual", async () => {
    const { copiarDocumento } = await import("@/lib/servicos/vendas");
    await liberarChave();
    const cr = await garantirCreditoDeImpostos();
    const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "n5.xml"), { taxRateId: (await aliquotaComCredito()).id });
    const origem = await conta(id);
    for (const alvo of ["PURCHASE_ORDER", "BILL"] as const) {
      const copia = await conta(await copiarDocumento(id, alvo, "Teste"));
      expect(copia.total, alvo).toBe(origem.total);
      expect(copia.lines.some((l) => l.accountId === cr.conta || Object.values(cr.aliquotas).includes(l.taxRateId ?? "")), alvo).toBe(false);
      expect(copia.lines.every((l) => l.lineAmount >= 0), alvo).toBe(true);
    }
  });
});

describe("N4/N2 na edição de conta aprovada", () => {
  it("editar conta a pagar aprovada com crédito segue as mesmas regras (sem impostos, crédito em dobro, linhas travadas)", async () => {
    const { editarAprovada } = await import("@/lib/servicos/vendas");
    await liberarChave();
    const cr = await garantirCreditoDeImpostos();
    const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "aprovada.xml"), { taxRateId: (await aliquotaComCredito()).id });
    await changeStatus(id, "approve", "Teste");
    const c = await conta(id);
    const cmv = await prisma.account.findUniqueOrThrow({ where: { code: "5.1.01" } });
    const linhas = c.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, accountId: l.accountId, taxRateId: l.taxRateId ?? "" }));
    const base = { id, type: "BILL" as const, contactId: c.contactId, issueDate: c.issueDate, dueDate: c.dueDate, reference: c.reference, taxMode: "INCLUSIVE" as const };
    await expect(editarAprovada({ ...base, taxMode: "NONE", lines: linhas }, "Teste")).rejects.toThrow("“Sem impostos” apagaria o crédito");
    await expect(editarAprovada({ ...base, lines: linhas.map((l) => (l.accountId === cr.conta ? l : { ...l, accountId: cmv.id, taxRateId: cmv.taxRateId! })) }, "Teste")).rejects.toThrow("para o crédito não entrar em dobro");
    await expect(editarAprovada({ ...base, lines: linhas.filter((l) => l.taxRateId !== cr.aliquotas.PIS) }, "Teste")).rejects.toThrow("As linhas de crédito da NF-e ficam travadas");
  });
});

describe("S9: empresa industrial (IPI recuperável)", () => {
  it("padrão é não; com sim (gravado nas configurações financeiras), o IPI da NF-e vira crédito na 1.1.20 e sai da base de PIS/COFINS", async () => {
    await liberarChave();
    const { salvarFinanceiro } = await import("@/app/acoes/configuracoes");
    const empresa = await prisma.company.findFirstOrThrow();
    expect(empresa.ipiRecuperavel).toBe(false);
    await comoUsuario("ADMIN");
    const campos = { fiscalYearStart: empresa.fiscalYearStart, timezone: empresa.timezone, reportBasis: empresa.reportBasis, pisCofinsRegime: empresa.pisCofinsRegime, ipiRecuperavel: "SIM" };
    expect((await salvarFinanceiro(undefined, form(campos)))?.ok).toBeTruthy();
    expect((await prisma.company.findFirstOrThrow()).ipiRecuperavel).toBe(true);
    await comoUsuario("FINANCEIRO");
    try {
      const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "s9.xml"), { taxRateId: (await aliquotaComCredito()).id });
      const cr = await garantirCreditoDeImpostos();
      const c = await conta(id);
      // café: 300 + 20 (frete) − 36 (ICMS) = 284,00 → PIS 4,69 e COFINS 21,58; açúcar 70,40 → 1,16 e 5,35
      expect([doImposto(c.lines, cr, "ICMS"), doImposto(c.lines, cr, "PIS"), doImposto(c.lines, cr, "COFINS"), doImposto(c.lines, cr, "IPI")]).toEqual([4_560, 585, 2_693, 1_500]);
      expect(c.total).toBe(41_500);
      const tecnica = await prisma.taxRate.findUniqueOrThrow({ where: { id: cr.aliquotas.IPI } });
      expect(tecnica.systemKey).toBe("CREDITO_NFE_IPI");
    } finally {
      await prisma.company.update({ where: { id: empresa.id }, data: { ipiRecuperavel: false } });
    }
  });
});

describe("N6: conta a pagar da NF-e não é recorrente", () => {
  const mensagem = "Conta a pagar da NF-e não pode ser recorrente: a nota e o crédito de impostos valem uma vez só.";
  const comoEdicao = (c: Awaited<ReturnType<typeof conta>>, extra: Record<string, unknown> = {}) => ({
    id: c.id,
    type: "BILL" as const,
    contactId: c.contactId,
    issueDate: c.issueDate,
    dueDate: c.dueDate,
    reference: c.reference,
    taxMode: c.taxMode as "INCLUSIVE" | "NONE",
    lines: c.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, accountId: l.accountId, taxRateId: l.taxRateId ?? "" })),
    ...extra,
  });

  it("marcar como recorrente é recusado no servidor: com linha de crédito e também só com a chave da NF-e", async () => {
    await liberarChave();
    const [comCredito] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "n6a.xml"), { taxRateId: (await aliquotaComCredito()).id });
    await expect(saveDocument(comoEdicao(await conta(comCredito), { recurring: true, frequency: "MENSAL" }), "draft", "Teste")).rejects.toThrow(mensagem);
    await liberarChave();
    const [semCredito] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "n6b.xml"));
    expect((await conta(semCredito)).nfeKey).toBe(CHAVE);
    await expect(saveDocument(comoEdicao(await conta(semCredito), { recurring: true, frequency: "MENSAL" }), "draft", "Teste")).rejects.toThrow(mensagem);
    expect((await conta(semCredito)).recurring).toBe(false);
  });

  it("modelo antigo já recorrente com crédito: a conta gerada sai sem as linhas de crédito, com o mesmo total", async () => {
    const { gerarRecorrentes } = await import("@/lib/servicos/vendas");
    await liberarChave();
    const cr = await garantirCreditoDeImpostos();
    const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "n6c.xml"), { taxRateId: (await aliquotaComCredito()).id });
    // dado antigo: marcado como recorrente antes da trava
    await prisma.document.update({ where: { id }, data: { recurring: true, frequency: "MENSAL", nextRunDate: today(), endDate: today(), recurringAction: "DRAFT" } });
    try {
      await gerarRecorrentes(today());
      const gerada = await prisma.document.findFirstOrThrow({ where: { generatedFromId: id }, include: { lines: true } });
      expect(gerada.total).toBe((await conta(id)).total);
      expect(gerada.lines.some((l) => l.accountId === cr.conta || Object.values(cr.aliquotas).includes(l.taxRateId ?? ""))).toBe(false);
      expect(gerada.nfeKey).toBeNull();
    } finally {
      await prisma.document.update({ where: { id }, data: { recurring: false, nextRunDate: null } });
    }
  });
});

describe("S10: empresa industrial com “Compras sem crédito”", () => {
  it("IPI recuperável não credita o IPI quando a alíquota escolhida é sem crédito", async () => {
    await liberarChave();
    const empresa = await prisma.company.findFirstOrThrow();
    await prisma.company.update({ where: { id: empresa.id }, data: { ipiRecuperavel: true } });
    try {
      const sem = await prisma.taxRate.findFirstOrThrow({ where: { name: "Compras sem crédito" } });
      const [id] = await criarContaDaNFe(await naCaixa(NFE_COM_IMPOSTOS, "s10.xml"), { taxRateId: sem.id });
      const cr = await garantirCreditoDeImpostos();
      const c = await conta(id);
      expect(c.lines.some((l) => l.accountId === cr.conta)).toBe(false);
      expect(c.taxMode).toBe("NONE");
      expect(c.total).toBe(41_500);
    } finally {
      await prisma.company.update({ where: { id: empresa.id }, data: { ipiRecuperavel: false } });
    }
  });
});
