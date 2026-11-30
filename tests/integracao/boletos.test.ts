// Spec 13, frente A (Z2): boleto na fatura (PDF e página pública), remessa de cobrança CNAB 240 e
// importação do retorno: liquidação dá baixa, rejeição fica na fatura, nada se repete.
import { mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { codigoDaLinha } from "@/lib/contabil/boleto";
import { recordPayment, removePayment, saveDocument, voidDocument } from "@/lib/servicos/documentos";
import { excluirContaBancaria } from "@/lib/servicos/banco";
import { editarAprovada } from "@/lib/servicos/vendas";
import { dadosPdf, pdfDoDocumento } from "@/lib/documentos/pdf";
import { boletoDoDocumento, boletosDaFatura, gerarNovoBoleto, gerarRemessa, importarRetorno, importarRetornosDaPasta, previaRemessa, salvarCobranca } from "@/lib/servicos/boletos";
import { importarRetornoAcao } from "@/app/acoes/boletos";
import { salvarEmpresa } from "@/app/acoes/config";
import { salvarContato } from "@/app/acoes/cadastros";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

let bankAccountId = "";
let contaBancoId = "";
const pasta = mkdtempSync(path.join(tmpdir(), "prumo-retorno-"));

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
  const banco = await prisma.bankAccount.findFirstOrThrow({ include: { account: true }, orderBy: { account: { code: "asc" } } });
  await prisma.bankAccount.update({ where: { id: banco.id }, data: { bankCode: "341", agency: "0001", number: "12345-6" } });
  bankAccountId = banco.id;
  contaBancoId = banco.accountId;
  await salvarCobranca({ ativo: true, bankAccountId, carteira: "109", convenio: "", instrucoes: "Não receber após 30 dias." });
});
afterAll(async () => {
  // Os outros arquivos de teste usam o mesmo banco: o boleto volta a ficar desligado.
  await prisma.contaCobranca.updateMany({ data: { ativo: false } });
  rmSync(pasta, { recursive: true, force: true });
  await prisma.$disconnect();
});

let seq = 0;
async function cliente(extra: Record<string, unknown> = {}) {
  seq++;
  return prisma.contact.create({
    data: { name: `Cliente boleto ${seq}`, isCustomer: true, document: "45.987.321/0001-60", billingStreet: "Av. Beira-Mar, 3354", billingCity: "Santos", billingState: "SP", billingZip: "11010-010", ...extra },
  });
}
async function fatura(contactId: string, valor = 44_840, extra: Record<string, unknown> = {}) {
  return saveDocument({ type: "INVOICE", contactId, issueDate: today(), dueDate: addDays(today(), 20), taxMode: "NONE", lines: [{ description: "Consultoria", quantity: 1, unitPrice: valor }], ...extra }, "approve", "Teste");
}
const doc = (id: string) => prisma.document.findUniqueOrThrow({ where: { id } });

/** Linha de 240 posições montada no teste, campo a campo. */
function linha(campos: [number, string][]): string {
  const l = Array.from({ length: 240 }, () => " ");
  for (const [de, v] of campos) for (let i = 0; i < v.length; i++) l[de - 1 + i] = v[i];
  return l.join("");
}
const n = (v: number, t: number) => String(v).padStart(t, "0");
const ddmmaaaa = (d: Date) => `${n(d.getUTCDate(), 2)}${n(d.getUTCMonth() + 1, 2)}${d.getUTCFullYear()}`;
let nsa = 0;
/**
 * Retorno do banco montado no teste: header com a agência e a conta da cobrança (Itaú: 54-57 e
 * 66-70), T e U de cada ocorrência (Itaú: nosso número e DAC em 41-49) e os trailers com as contagens.
 */
function retorno(ocorrencias: { codigo: string; nosso: string; seu?: string; valor: number; tarifa?: number; motivos?: string; pago?: number; juros?: number; desconto?: number; abatimento?: number; ocorr?: Date; credito?: Date }[], banco = "341", conta: { agencia?: string; conta?: string } = {}) {
  const ls = [linha([[1, banco], [4, "0000"], [8, "0"], [54, conta.agencia ?? "0001"], [66, conta.conta ?? "12345"], [143, "2"], [144, ddmmaaaa(today())], [158, n(++nsa, 6)]]), linha([[1, banco], [4, "0001"], [8, "1"], [9, "T"], [10, "01"]])];
  let s = 0;
  for (const o of ocorrencias) {
    ls.push(linha([[1, banco], [4, "0001"], [8, "3"], [9, n(++s, 5)], [14, "T"], [16, o.codigo], [38, "109"], [41, o.nosso], [59, o.seu ?? ""], [74, ddmmaaaa(addDays(today(), 20))], [82, n(o.valor, 15)], [199, n(o.tarifa ?? 0, 15)], [214, o.motivos ?? ""]]));
    ls.push(linha([[1, banco], [4, "0001"], [8, "3"], [9, n(++s, 5)], [14, "U"], [16, o.codigo], [18, n(o.juros ?? 0, 15)], [33, n(o.desconto ?? 0, 15)], [48, n(o.abatimento ?? 0, 15)], [78, n(o.pago ?? 0, 15)], [138, o.ocorr ? ddmmaaaa(o.ocorr) : "00000000"], [146, o.credito ? ddmmaaaa(o.credito) : "00000000"]]));
  }
  ls.push(linha([[1, banco], [4, "0001"], [8, "5"], [18, n(s + 2, 6)]]));
  ls.push(linha([[1, banco], [4, "9999"], [8, "9"], [18, "000001"], [24, n(ls.length + 1, 6)]]));
  return ls.join("\r\n") + "\r\n";
}

describe("Z2: dados de cobrança da conta bancária", () => {
  it("ligar o boleto exige banco com layout e carteira", async () => {
    await expect(salvarCobranca({ ativo: true, bankAccountId, carteira: "", convenio: "", instrucoes: "" })).rejects.toThrow("carteira");
    await expect(salvarCobranca({ ativo: true, bankAccountId: "", carteira: "109", convenio: "", instrucoes: "" })).rejects.toThrow("Escolha a conta");
    await salvarCobranca({ ativo: true, bankAccountId, carteira: "109", convenio: "", instrucoes: "Não receber após 30 dias." });
    expect(await prisma.contaCobranca.findUniqueOrThrow({ where: { bankAccountId } })).toMatchObject({ ativo: true, carteira: "109" });
  });
});

/** Gera a remessa da fatura (boleto ENVIADO). */
async function registrada(valor: number, extraCliente: Record<string, unknown> = {}) {
  const c = await cliente(extraCliente);
  const id = await fatura(c.id, valor);
  await gerarRemessa("Teste");
  return { id, c, b: await prisma.boleto.findFirstOrThrow({ where: { vigente: id } }) };
}
/** Banco confirma a entrada do boleto (ocorrência 02). */
const confirmar = (nosso: string, valor: number) => importarRetorno("CONF.ret", retorno([{ codigo: "02", nosso, valor, ocorr: today() }]), "Teste");

describe("Z2: boleto na fatura", () => {
  it("C1 e S4: antes do registro o PDF e o link avisam 'aguardando registro no banco', sem linha digitável; abrir não cria boleto", async () => {
    const c = await cliente();
    const id = await fatura(c.id);
    const antes = (await prisma.contaCobranca.findUniqueOrThrow({ where: { bankAccountId } })).proximoNossoNumero;
    const dados = await dadosPdf(id);
    expect(dados?.boleto).toBeNull();
    expect(dados?.boletoAviso).toContain("aguardando registro no banco");
    expect((await boletoDoDocumento(await doc(id)))?.ficha).toBeNull();
    expect(await prisma.boleto.count({ where: { documentId: id } })).toBe(0);
    expect((await prisma.contaCobranca.findUniqueOrThrow({ where: { bankAccountId } })).proximoNossoNumero).toBe(antes);
    // Enviado na remessa, mas ainda sem a confirmação do banco: continua o aviso.
    await gerarRemessa("Teste");
    expect((await dadosPdf(id))?.boleto).toBeNull();
  });

  it("C1: com a entrada confirmada pelo banco, a ficha aparece no PDF, com a linha que confere com o código de barras", async () => {
    const { id, c, b } = await registrada(44_840);
    await confirmar(b.nossoNumeroArquivo, 44_840);
    const dados = await dadosPdf(id);
    expect(dados?.boletoAviso).toBeFalsy();
    expect(dados?.boleto).toMatchObject({ banco: "341-7", valor: 44_840, numeroDocumento: (await doc(id)).number, nossoNumero: b.nossoNumeroImpresso, pagador: expect.objectContaining({ nome: c.name }) });
    expect(codigoDaLinha(dados!.boleto!.linhaDigitavel)).toBe(dados!.boleto!.codigoBarras);
    expect(dados!.boleto!.codigoBarras.slice(9, 19)).toBe("0000044840");
    const pdf = await pdfDoDocumento(id);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("rascunho, fatura em moeda estrangeira e fatura paga não têm boleto nem aviso", async () => {
    const c = await cliente();
    const rascunho = await saveDocument({ type: "INVOICE", contactId: c.id, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "X", quantity: 1, unitPrice: 1_000 }] }, "draft", "Teste");
    expect(await dadosPdf(rascunho)).toMatchObject({ boleto: null, boletoAviso: undefined });
    await prisma.currency.upsert({ where: { code: "USD" }, create: { code: "USD", name: "Dólar americano", symbol: "US$", rate: 5 }, update: {} });
    const usd = await fatura(c.id, 1_000, { currency: "USD", exchangeRate: 5 });
    expect(await dadosPdf(usd)).toMatchObject({ boleto: null, boletoAviso: undefined });
    const paga = await fatura(c.id, 1_000);
    await recordPayment({ documentId: paga, amount: 1_000, date: today(), bankAccountId }, "Teste");
    expect(await dadosPdf(paga)).toMatchObject({ boleto: null, boletoAviso: undefined });
  });

  it("antes da remessa vale o saldo de agora; depois do registro, saldo diferente pede boleto novo e a baixa do antigo", async () => {
    const c = await cliente();
    const id = await fatura(c.id, 10_000);
    await recordPayment({ documentId: id, amount: 4_000, date: today(), bankAccountId }, "Teste");
    await gerarRemessa("Teste");
    const primeiro = await prisma.boleto.findFirstOrThrow({ where: { vigente: id } });
    expect(primeiro.valor).toBe(6_000);
    await confirmar(primeiro.nossoNumeroArquivo, 6_000);
    await recordPayment({ documentId: id, amount: 1_000, date: today(), bankAccountId }, "Teste");
    expect((await boletoDoDocumento(await doc(id)))?.ficha).toBeNull();
    expect((await boletosDaFatura(id)).desatualizado).toBe(true);
    const novo = await gerarNovoBoleto(id, "Teste");
    expect(novo).toMatchObject({ valor: 5_000, status: "EMITIDO" });
    expect(novo.nossoNumeroImpresso).not.toBe(primeiro.nossoNumeroImpresso);
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: primeiro.id } })).toMatchObject({ status: "BAIXA_PENDENTE", vigente: null });
    const previa = await previaRemessa();
    expect(previa.baixas.map((b) => b.boletoId)).toContain(primeiro.id);
  });
});

describe("Z2: remessa de cobrança", () => {
  it("registra os boletos das faturas a vencer com pagador completo; deixa fora sem CPF/CNPJ; cada linha com 240 bytes", async () => {
    const ok = await fatura((await cliente()).id, 12_345);
    const semDoc = await fatura((await cliente({ document: "" })).id, 2_000);
    const previa = await previaRemessa();
    expect(previa.fora.find((f) => f.documentId === semDoc)?.motivo).toContain("CPF ou CNPJ do pagador");
    const remessa = await gerarRemessa("Teste");
    const linhas = remessa.conteudo.split("\r\n").filter(Boolean);
    expect(linhas.every((l) => Buffer.byteLength(l) === 240)).toBe(true);
    const b = await prisma.boleto.findFirstOrThrow({ where: { vigente: ok } });
    expect(b).toMatchObject({ status: "ENVIADO", remessaId: remessa.id });
    expect(linhas.some((l) => l[13] === "P" && l.slice(40, 49) === b.nossoNumeroArquivo && l.slice(85, 100) === "000000000012345")).toBe(true);
    expect(await prisma.boleto.findUnique({ where: { vigente: semDoc } })).toBeNull();
    expect((await prisma.history.findMany({ where: { documentId: ok } })).map((h) => h.action)).toContain("Boleto enviado ao banco");
    // O mesmo boleto não vai de novo; o NSA cresce.
    const outra = await fatura((await cliente()).id, 3_000);
    const segunda = await gerarRemessa("Teste");
    expect(segunda.numero).toBe(remessa.numero + 1);
    expect(segunda.conteudo.split("\r\n").some((l) => l[13] === "P" && l.slice(40, 49) === b.nossoNumeroArquivo)).toBe(false);
    expect((await prisma.boleto.findFirstOrThrow({ where: { vigente: outra } })).remessaId).toBe(segunda.id);
  });

  it("fatura anulada com boleto no banco vira pedido de baixa (movimento 02)", async () => {
    const id = await fatura((await cliente()).id, 7_000);
    await gerarRemessa("Teste");
    const b = await prisma.boleto.findFirstOrThrow({ where: { vigente: id } });
    await voidDocument(id, "Teste");
    const r = await gerarRemessa("Teste");
    const p = r.conteudo.split("\r\n").find((l) => l[13] === "P" && l.slice(40, 49) === b.nossoNumeroArquivo)!;
    expect(p.slice(15, 17)).toBe("02");
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "BAIXA_SOLICITADA", vigente: null });
  });
});

describe("Z2: retorno de cobrança", () => {

  it("liquidação dá baixa na fatura, no banco da cobrança e na data do crédito; tarifa em despesa bancária; importar de novo não repete", async () => {
    const { id, b } = await registrada(44_840);
    const credito = addDays(today(), -1);
    const arquivo = retorno([
      { codigo: "02", nosso: b.nossoNumeroArquivo, valor: 44_840, tarifa: 180, ocorr: addDays(today(), -3), credito: addDays(today(), -3) },
      { codigo: "06", nosso: b.nossoNumeroArquivo, valor: 44_840, tarifa: 250, pago: 44_840, ocorr: addDays(today(), -2), credito },
    ]);
    const r = await importarRetorno("RET001.ret", arquivo, "Teste");
    expect(r).toMatchObject({ lidas: 2, aplicadas: 2, jaImportadas: 0, erros: 0 });
    const f = await prisma.document.findUniqueOrThrow({ where: { id }, include: { payments: true } });
    expect(f).toMatchObject({ status: "PAID", amountDue: 0 });
    expect(f.payments).toEqual([expect.objectContaining({ bankAccountId, amount: 44_840, date: credito })]);
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "LIQUIDADO", valorPago: 44_840, tarifas: 430 });
    const tarifas = await prisma.journalLine.findMany({ where: { journal: { sourceType: "BANK", sourceId: b.id, status: "POSTED" } }, include: { account: true } });
    expect(tarifas.filter((l) => l.debit).map((l) => [l.account.name, l.debit])).toEqual([
      ["Tarifas bancárias", 180],
      ["Tarifas bancárias", 250],
    ]);
    expect(tarifas.filter((l) => l.credit).every((l) => l.accountId === contaBancoId)).toBe(true);

    const de_novo = await importarRetorno("RET001.ret", arquivo, "Teste");
    expect(de_novo).toMatchObject({ lidas: 2, aplicadas: 0, jaImportadas: 2 });
    expect(de_novo.repetidoDe).not.toBeNull();
    expect(await prisma.payment.count({ where: { documentId: id } })).toBe(1);
    expect(await prisma.journalLine.count({ where: { journal: { sourceType: "BANK", sourceId: b.id }, debit: { gt: 0 } } })).toBe(2);
  });

  it("rejeição fica visível na fatura com o motivo; boleto novo resolve", async () => {
    const { id, b } = await registrada(9_000);
    const r = await importarRetorno("RET002.ret", retorno([{ codigo: "03", nosso: b.nossoNumeroArquivo, valor: 9_000, motivos: "4648" }]), "Teste");
    expect(r.linhas[0]).toMatchObject({ resultado: "APLICADA", fatura: (await doc(id)).number });
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "REJEITADO", motivo: "46 Tipo/número de inscrição do pagador inválidos; 48 CEP inválido" });
    const historico = await prisma.history.findFirstOrThrow({ where: { documentId: id, action: "Boleto rejeitado pelo banco" } });
    expect(historico.detail).toContain("48 CEP inválido");
    const tela = await boletosDaFatura(id);
    expect(tela.vigente?.status).toBe("REJEITADO");
    expect(tela.podeGerarNovo).toBe(true);
    expect((await boletoDoDocumento(await doc(id)))?.ficha).toBeNull();
    const novo = await gerarNovoBoleto(id, "Teste");
    expect(novo.status).toBe("EMITIDO");
  });

  it("liquidação de fatura já paga por fora não paga de novo: fica para conferir", async () => {
    const { id, b } = await registrada(5_000);
    await recordPayment({ documentId: id, amount: 5_000, date: today(), bankAccountId }, "Teste");
    const r = await importarRetorno("RET003.ret", retorno([{ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 5_000, pago: 5_000, ocorr: today(), credito: today() }]), "Teste");
    expect(r.linhas[0].resultado).toBe("CONFERIR");
    expect(await prisma.payment.count({ where: { documentId: id } })).toBe(1);
  });

  it("nosso número desconhecido e retorno de outro banco", async () => {
    const r = await importarRetorno("RET004.ret", retorno([{ codigo: "06", nosso: "999999999", valor: 100, pago: 100 }]), "Teste");
    expect(r).toMatchObject({ naoEncontradas: 1, aplicadas: 0 });
    await expect(importarRetorno("RET005.ret", retorno([], "237"), "Teste")).rejects.toThrow("banco 237");
  });

  it("tela própria: a ação importa o arquivo enviado e abre o resultado; quem só lê não importa", async () => {
    const { id, b } = await registrada(3_300);
    const fd = form({});
    fd.set("arquivo", new File([retorno([{ codigo: "02", nosso: b.nossoNumeroArquivo, valor: 3_300 }])], "RET006.ret"));
    const destino = await destinoDoRedirect(importarRetornoAcao(undefined, fd));
    expect(destino).toMatch(/^\/vendas\/boletos\/importar\?retorno=/);
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "REGISTRADO" });
    expect((await doc(id)).status).toBe("AUTHORISED");
    await comoUsuario("LEITURA");
    try {
      expect(await importarRetornoAcao(undefined, fd)).toMatchObject({ error: expect.any(String) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });

  it("rotina boletos:retorno importa os arquivos da pasta e move para importados", async () => {
    const { id, b } = await registrada(8_800);
    writeFileSync(path.join(pasta, "RET007.ret"), retorno([{ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 8_800, pago: 8_800, ocorr: today(), credito: today() }]), "latin1");
    const msg = await importarRetornosDaPasta(pasta);
    expect(msg).toContain("RET007.ret: 1 aplicada(s)");
    expect((await doc(id)).status).toBe("PAID");
    expect(existsSync(path.join(pasta, "RET007.ret"))).toBe(false);
    expect(readdirSync(path.join(pasta, "importados")).some((f) => f.endsWith("RET007.ret"))).toBe(true);
    expect(await importarRetornosDaPasta("")).toContain("não configurado");
  });

  it("nosso número sem os zeros à esquerda acha o boleto daquele número, não outro que só termina igual", async () => {
    // Garante boletos até o sequencial 4 na conta (o 1 tem nosso número de arquivo 000000014).
    while ((await prisma.boleto.count({ where: { bankAccountId } })) < 4) await registrada(1_000);
    const quatro = await prisma.boleto.findFirstOrThrow({ where: { bankAccountId, sequencial: 4 } });
    const um = await prisma.boleto.findFirstOrThrow({ where: { bankAccountId, sequencial: 1 } });
    expect(um.nossoNumeroArquivo.endsWith("4")).toBe(true);
    const r = await importarRetorno("RET008.ret", retorno([{ codigo: "28", nosso: "4", valor: 0, tarifa: 50 }]), "Teste");
    expect(r.linhas[0]).toMatchObject({ resultado: "APLICADA", documentId: quatro.documentId });
    const { id, b } = await registrada(4_400);
    const semZeros = await importarRetorno("RET009.ret", retorno([{ codigo: "02", nosso: b.nossoNumeroArquivo.replace(/^0+/, ""), valor: 4_400 }]), "Teste");
    expect(semZeros.linhas[0]).toMatchObject({ resultado: "APLICADA", documentId: id });
  });

  it("rotina: arquivo que não importa sai da pasta para com-erro (não repete a cada rodada)", async () => {
    writeFileSync(path.join(pasta, "OUTRO.ret"), retorno([], "237"), "latin1");
    const msg = await importarRetornosDaPasta(pasta);
    expect(msg).toContain("banco 237");
    expect(existsSync(path.join(pasta, "OUTRO.ret"))).toBe(false);
    expect(readdirSync(path.join(pasta, "com-erro")).some((f) => f.endsWith("OUTRO.ret"))).toBe(true);
  });

  it("editar a fatura aprovada depois do registro também pede boleto novo", async () => {
    const { id, c } = await registrada(6_000);
    const f = await doc(id);
    await editarAprovada({ id, type: "INVOICE", contactId: c.id, issueDate: f.issueDate, dueDate: f.dueDate, taxMode: "NONE", lines: [{ description: "Consultoria", quantity: 1, unitPrice: 7_000 }] }, "Teste");
    expect((await boletosDaFatura(id)).desatualizado).toBe(true);
    expect((await boletoDoDocumento(await doc(id)))?.ficha).toBeNull();
  });
});

describe("Z2, revisão: saldo, juros, desconto, conta do arquivo, tarifas iguais, anulação e conta bancária", () => {
  const ocorrencia = (o: Parameters<typeof retorno>[0][number]) => retorno([{ ocorr: today(), credito: today(), ...o }]);
  const receita = () => prisma.account.findFirstOrThrow({ where: { name: "Receitas financeiras" } });

  it("B3: pagamento a menor deixa o saldo cobrável: volta à prévia, boleto novo do saldo, e o PDF mostra o do saldo depois do registro", async () => {
    const { id, b } = await registrada(10_000);
    await confirmar(b.nossoNumeroArquivo, 10_000);
    await importarRetorno("PARCIAL.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 10_000, pago: 6_000 }), "Teste");
    expect(await doc(id)).toMatchObject({ status: "AUTHORISED", amountDue: 4_000 });
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "LIQUIDADO", vigente: null });
    expect((await previaRemessa()).entradas.map((e) => e.numero)).toContain((await doc(id)).number);
    expect((await boletosDaFatura(id)).podeGerarNovo).toBe(true);
    expect((await dadosPdf(id))?.boletoAviso).toContain("aguardando registro");
    await gerarRemessa("Teste");
    const saldo = await prisma.boleto.findFirstOrThrow({ where: { vigente: id } });
    expect(saldo.valor).toBe(4_000);
    await confirmar(saldo.nossoNumeroArquivo, 4_000);
    expect((await dadosPdf(id))?.boleto).toMatchObject({ valor: 4_000, nossoNumero: saldo.nossoNumeroImpresso });
  });

  it("B3: estornar o pagamento do boleto reabre a cobrança", async () => {
    const { id, b } = await registrada(7_700);
    await confirmar(b.nossoNumeroArquivo, 7_700);
    await importarRetorno("PAGO.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 7_700, pago: 7_700 }), "Teste");
    const pagamento = await prisma.payment.findFirstOrThrow({ where: { documentId: id } });
    await removePayment(pagamento.id, "Teste");
    expect(await doc(id)).toMatchObject({ status: "AUTHORISED", amountDue: 7_700 });
    expect((await previaRemessa()).entradas.map((e) => e.numero)).toContain((await doc(id)).number);
    expect((await boletosDaFatura(id)).podeGerarNovo).toBe(true);
    expect((await prisma.history.findMany({ where: { documentId: id } })).map((h) => h.action)).toContain("Pagamento do boleto estornado");
  });

  it("B4: juros e multa vão para receita financeira; a fatura recebe só o valor dela; nada vira crédito do cliente", async () => {
    const { id, c, b } = await registrada(10_000);
    const r = await importarRetorno("JUROS.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 10_000, juros: 300, pago: 10_300 }), "Teste");
    expect(r.erros).toBe(0);
    expect(await doc(id)).toMatchObject({ status: "PAID", amountDue: 0 });
    expect((await prisma.payment.findFirstOrThrow({ where: { documentId: id } })).amount).toBe(10_000);
    expect(await prisma.credit.count({ where: { contactId: c.id } })).toBe(0);
    const linhas = await prisma.journalLine.findMany({ where: { journal: { sourceId: b.id, status: "POSTED" }, accountId: (await receita()).id } });
    expect(linhas.map((l) => l.credit)).toEqual([300]);
  });

  it("B4: desconto e abatimento do banco quitam a fatura em despesa de descontos; o excedente real vira crédito", async () => {
    const { id, b } = await registrada(10_000);
    await importarRetorno("DESC.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 10_000, desconto: 200, abatimento: 100, pago: 9_700 }), "Teste");
    expect(await doc(id)).toMatchObject({ status: "PAID", amountDue: 0 });
    expect((await prisma.payment.findFirstOrThrow({ where: { documentId: id } })).amount).toBe(9_700);
    const desc = await prisma.journalLine.findMany({ where: { journal: { sourceId: b.id, status: "POSTED" }, debit: { gt: 0 }, account: { name: "Descontos concedidos" } } });
    expect(desc.map((l) => l.debit)).toEqual([300]);

    const mais = await registrada(5_000);
    await importarRetorno("MAIS.ret", ocorrencia({ codigo: "06", nosso: mais.b.nossoNumeroArquivo, valor: 5_000, pago: 5_500 }), "Teste");
    expect(await doc(mais.id)).toMatchObject({ status: "PAID", amountDue: 0 });
    expect((await prisma.credit.findFirstOrThrow({ where: { contactId: mais.c.id } })).amount).toBe(500);
  });

  it("B5: retorno de outra conta do mesmo banco é recusado e não mexe em fatura nenhuma", async () => {
    const { id, b } = await registrada(2_200);
    await expect(importarRetorno("OUTRA.ret", retorno([{ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 2_200, pago: 2_200, ocorr: today(), credito: today() }], "341", { conta: "99999" }), "Teste")).rejects.toThrow("conta");
    expect(await doc(id)).toMatchObject({ status: "AUTHORISED", amountDue: 2_200 });
  });

  it("S2: duas tarifas iguais do mesmo boleto no mesmo arquivo entram as duas; importar de novo não repete", async () => {
    const { b } = await registrada(1_100);
    const arquivo = retorno([
      { codigo: "28", nosso: b.nossoNumeroArquivo, valor: 1_100, tarifa: 90, ocorr: today() },
      { codigo: "28", nosso: b.nossoNumeroArquivo, valor: 1_100, tarifa: 90, ocorr: today() },
    ]);
    expect(await importarRetorno("TARIFAS.ret", arquivo, "Teste")).toMatchObject({ aplicadas: 2, jaImportadas: 0 });
    expect((await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).tarifas).toBe(180);
    expect(await importarRetorno("TARIFAS.ret", arquivo, "Teste")).toMatchObject({ aplicadas: 0, jaImportadas: 2 });
    expect((await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).tarifas).toBe(180);
  });

  it("C6: anular a fatura cancela na hora o boleto que não foi ao banco, e o cartão some", async () => {
    const c = await cliente();
    const id = await fatura(c.id, 3_000);
    const b = await gerarNovoBoleto(id, "Teste");
    await voidDocument(id, "Teste");
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "SUBSTITUIDO", vigente: null });
    expect((await boletosDaFatura(id)).mostrar).toBe(false);
  });

  it("C6 e C2: anular a fatura com boleto no banco pede a baixa, mesmo com o cadastro do pagador incompleto", async () => {
    const { id, c, b } = await registrada(3_300);
    await voidDocument(id, "Teste");
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "BAIXA_PENDENTE", vigente: null });
    await prisma.contact.update({ where: { id: c.id }, data: { document: "", billingZip: "" } });
    const r = await gerarRemessa("Teste");
    expect(r.conteudo.split("\r\n").some((l) => l[13] === "P" && l.slice(40, 49) === b.nossoNumeroArquivo && l.slice(15, 17) === "02")).toBe(true);
  });

  it("S5: o banco reenvia a liquidação em outro arquivo (outro NSA): sem efeito, e a tarifa não entra de novo", async () => {
    const { id, b } = await registrada(6_600);
    await importarRetorno("LIQ-A.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 6_600, pago: 6_600, tarifa: 150 }), "Teste");
    const reenvio = await importarRetorno("LIQ-B.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 6_600, pago: 6_600, tarifa: 150 }), "Teste");
    expect(reenvio.linhas[0].resultado).toBe("SEM_EFEITO");
    expect((await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).tarifas).toBe(150);
    expect(await prisma.journalLine.count({ where: { journal: { sourceType: "BANK", sourceId: b.id, status: "POSTED" }, debit: { gt: 0 }, account: { name: "Tarifas bancárias" } } })).toBe(1);
    expect(await prisma.payment.count({ where: { documentId: id } })).toBe(1);
  });

  it("v11.0: o cadastro da empresa aceita CNPJ alfanumérico com DV certo e recusa DV errado", async () => {
    await comoUsuario("ADMIN");
    const antes = await prisma.company.findFirstOrThrow();
    const campos = { name: antes.name, legalName: antes.legalName, email: antes.email, phone: antes.phone, address: antes.address, city: antes.city, state: antes.state, zip: antes.zip };
    try {
      expect(await salvarEmpresa(undefined, form({ ...campos, cnpj: "12.ABC.345/01DE-36" }))).toMatchObject({ error: expect.stringContaining("CNPJ") });
      expect(await salvarEmpresa(undefined, form({ ...campos, cnpj: "12.ABC.345/01DE-35" }))).toMatchObject({ ok: expect.any(String) });
      expect((await prisma.company.findFirstOrThrow()).cnpj).toBe("12.ABC.345/01DE-35");
      // O CNPJ que já estava gravado continua salvando os outros campos.
      await prisma.company.update({ where: { id: antes.id }, data: { cnpj: antes.cnpj } });
      expect(await salvarEmpresa(undefined, form({ ...campos, cnpj: antes.cnpj }))).toMatchObject({ ok: expect.any(String) });
    } finally {
      await prisma.company.update({ where: { id: antes.id }, data: { cnpj: antes.cnpj } });
      await comoUsuario("FINANCEIRO");
    }
  });

  it("seed: o CNPJ de exemplo da empresa tem DV correto (fictício)", async () => {
    const { validarCnpj } = await import("@/lib/contabil/contatos");
    const c = await prisma.company.findFirstOrThrow();
    expect(validarCnpj(c.cnpj)).toBe(true);
  });

  it("v11.0: empresa com CNPJ alfanumérico liga o boleto e gera a remessa, sem bloqueio", async () => {
    const antes = await prisma.company.findFirstOrThrow();
    await prisma.company.update({ where: { id: antes.id }, data: { cnpj: "12.ABC.345/01DE-35" } });
    try {
      await salvarCobranca({ ativo: true, bankAccountId, carteira: "109", convenio: "", instrucoes: "Não receber após 30 dias." });
      expect((await previaRemessa()).faltas).toEqual([]);
      await fatura((await cliente()).id, 1_200);
      const r = await gerarRemessa("Teste");
      expect(r.conteudo.slice(17, 32)).toBe("2" + "12ABC34501DE35");
    } finally {
      await prisma.company.update({ where: { id: antes.id }, data: { cnpj: antes.cnpj } });
    }
  });

  it("F3: cliente com CNPJ de DV errado aparece na prévia como impedimento, antes do envio", async () => {
    const id = await fatura((await cliente({ document: "45.987.321/0001-55" })).id, 1_300);
    expect((await previaRemessa()).fora.find((f) => f.documentId === id)?.motivo).toContain("CPF ou CNPJ do pagador");
  });

  it("v11.0: o cliente com CNPJ alfanumérico entra na remessa, no formato da v11.0", async () => {
    const c = await cliente({ document: "12.ABC.345/01DE-35" });
    const id = await fatura(c.id, 1_500);
    expect((await previaRemessa()).entradas.map((e) => e.numero)).toContain((await doc(id)).number);
    const r = await gerarRemessa("Teste");
    const b = await prisma.boleto.findFirstOrThrow({ where: { vigente: id } });
    const linhas = r.conteudo.split("\r\n");
    const i = linhas.findIndex((l) => l[13] === "P" && l.slice(40, 49) === b.nossoNumeroArquivo);
    expect(linhas[i + 1].slice(17, 33)).toBe("2" + "12ABC34501DE35 ");
  });

  it("v11.0: o cadastro do contato aceita CNPJ alfanumérico com o DV da Receita e recusa DV errado", async () => {
    const ok = await destinoDoRedirect(salvarContato(undefined, form({ name: `Contato alfanumérico ${Date.now()}`, isCustomer: "on", document: "12.ABC.345/01DE-35" })));
    expect(ok).toMatch(/^\/contatos\//);
    expect(await salvarContato(undefined, form({ name: `Contato DV errado ${Date.now()}`, isCustomer: "on", document: "12.ABC.345/01DE-36" }))).toMatchObject({ error: "CPF/CNPJ inválido." });
  });

  const tarifasLancadas = (boletoId: string) => prisma.journalLine.count({ where: { journal: { sourceType: "BANK", sourceId: boletoId, status: "POSTED" }, debit: { gt: 0 }, account: { name: "Tarifas bancárias" } } });

  it("F1: o 02 com tarifa que chega depois de anular a fatura lança a tarifa uma vez; o reenvio em outro NSA não lança de novo", async () => {
    const { id, b } = await registrada(2_500);
    await voidDocument(id, "Teste");
    expect((await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("BAIXA_PENDENTE");
    await importarRetorno("CONF-A.ret", ocorrencia({ codigo: "02", nosso: b.nossoNumeroArquivo, valor: 2_500, tarifa: 180 }), "Teste");
    expect((await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).tarifas).toBe(180);
    expect(await tarifasLancadas(b.id)).toBe(1);
    const reenvio = await importarRetorno("CONF-B.ret", ocorrencia({ codigo: "02", nosso: b.nossoNumeroArquivo, valor: 2_500, tarifa: 180 }), "Teste");
    expect(reenvio.linhas[0].mensagem).toContain("Tarifa já lançada");
    expect(await tarifasLancadas(b.id)).toBe(1);
  });

  it("F1: o 02 com tarifa que chega depois do 06 (boleto já pago) lança a tarifa uma vez", async () => {
    const { b } = await registrada(2_700);
    await importarRetorno("PAGO-1.ret", ocorrencia({ codigo: "06", nosso: b.nossoNumeroArquivo, valor: 2_700, pago: 2_700 }), "Teste");
    await importarRetorno("CONF-1.ret", ocorrencia({ codigo: "02", nosso: b.nossoNumeroArquivo, valor: 2_700, tarifa: 120 }), "Teste");
    expect(await prisma.boleto.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "LIQUIDADO", tarifas: 120 });
    expect(await tarifasLancadas(b.id)).toBe(1);
    await importarRetorno("CONF-2.ret", ocorrencia({ codigo: "02", nosso: b.nossoNumeroArquivo, valor: 2_700, tarifa: 120 }), "Teste");
    expect(await tarifasLancadas(b.id)).toBe(1);
  });

  it("C3: conta bancária com cobrança ou boletos não é excluída", async () => {
    await expect(excluirContaBancaria(bankAccountId)).rejects.toThrow("boleto");
  });
});

