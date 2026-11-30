// Spec 03: testes puros de configurações (tokens, rotas públicas, fuso, exercício, câmbio, abertura, HMAC).
import { describe, expect, it } from "vitest";
import { confere, hashToken, novoToken, validade } from "@/lib/tokens";
import { rotaPublica } from "@/auth.config";
import { AnexoInvalido, validarAnexo } from "@/lib/anexos";
import { documentToPdf, type PdfDocInput } from "@/lib/exportar";
import { dateOnly, definirFuso, formatDate, fusoAtual, today } from "@/lib/contabil/datas";
import { FUSOS, fimDoExercicio, fusoValido, inicioDoExercicio } from "@/lib/contabil/exercicio";
import { converter, converterDocumento, formatarMoeda, pagamentoEmMoeda } from "@/lib/contabil/cambio";
import { postDocument, validateJournal } from "@/lib/contabil/razao";
import { contaDeBalanco, montarAbertura } from "@/lib/contabil/abertura";
import { assinar, eventosDe, lerBearer } from "@/lib/webhooks";
import { ipPrivado, validarUrlWebhook } from "@/lib/rede";

describe("tokens de convite e redefinição", () => {
  it("novoToken devolve token e hash diferentes, e o hash é o sha256 do token", () => {
    const a = novoToken();
    const b = novoToken();
    expect(a.token).not.toBe(a.hash);
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes em base64url
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(a.token)).toBe(a.hash);
  });

  it("confere aceita o token certo e recusa outro, vazio ou hash malformado", () => {
    const { token, hash } = novoToken();
    expect(confere(token, hash)).toBe(true);
    expect(confere(novoToken().token, hash)).toBe(false);
    expect(confere("", hash)).toBe(false);
    expect(confere(token, "abc")).toBe(false);
  });

  it("validade: convite vale 7 dias e redefinição 1 hora", () => {
    const agora = new Date("2026-11-14T15:00:00Z");
    expect(validade("INVITE", agora).toISOString()).toBe("2026-11-21T15:00:00.000Z");
    expect(validade("RESET", agora).toISOString()).toBe("2026-11-14T16:00:00.000Z");
  });
});

describe("rotas sem login", () => {
  it("convite, redefinição de senha e API por token passam sem sessão", () => {
    expect(rotaPublica("/convite/abc")).toBe(true);
    expect(rotaPublica("/senha/abc")).toBe(true);
    expect(rotaPublica("/api/v1/contatos")).toBe(true);
  });

  it("o resto do sistema continua exigindo login", () => {
    expect(rotaPublica("/")).toBe(false);
    expect(rotaPublica("/convites")).toBe(false);
    expect(rotaPublica("/configuracoes/usuarios")).toBe(false);
    expect(rotaPublica("/api/exportar/contabil")).toBe(false);
  });
});

// ---------- 2.1 Logo ----------
/** PNG de 1x1 pixel. */
const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");

describe("logo da empresa", () => {
  it("anexo da empresa aceita só PNG, JPG ou SVG até 1 MB", () => {
    expect(validarAnexo("logo.png", 2_000, "COMPANY")).toBe("image/png");
    expect(validarAnexo("logo.JPG", 2_000, "COMPANY")).toBe("image/jpeg");
    expect(validarAnexo("logo.svg", 2_000, "COMPANY")).toBe("image/svg+xml");
    expect(() => validarAnexo("logo.pdf", 2_000, "COMPANY")).toThrow(AnexoInvalido);
    expect(() => validarAnexo("logo.png", 1024 * 1024 + 1, "COMPANY")).toThrow(/1 MB/);
  });

  it("os outros registros seguem com a regra geral (sem SVG, até 10 MB)", () => {
    expect(() => validarAnexo("x.svg", 2_000, "Document")).toThrow(AnexoInvalido);
    expect(validarAnexo("nota.pdf", 5 * 1024 * 1024, "Document")).toBe("application/pdf");
  });

  it("o PDF da fatura desenha o logo quando há um", async () => {
    const base: PdfDocInput = {
      title: "Fatura",
      number: "FAT-1",
      status: "Aprovada",
      company: { name: "Empresa", cnpj: "1", address: "Rua", email: "a@b.c", phone: "1", color: "#0f766e", footer: "", paymentInfo: "" },
      contact: { name: "Cliente", document: "", address: "", email: "" },
      issueDate: "14/11/2026",
      dueDate: "",
      dueLabel: "Vencimento",
      reference: "",
      lines: [{ description: "Serviço", quantity: "1", unitPrice: 100, discount: "", taxAmount: 0, amount: 100 }],
      subtotal: 100,
      taxes: [],
      total: 100,
      paid: 0,
      due: 100,
      terms: "",
      inclusive: false,
    };
    const temImagem = (b: Uint8Array) => Buffer.from(b).toString("latin1").includes("/Subtype /Image");
    expect(temImagem(await documentToPdf(base))).toBe(false);
    expect(temImagem(await documentToPdf({ ...base, company: { ...base.company, logo: { bytes: PNG_1PX, mime: "image/png" } } }))).toBe(true);
  });
});

// ---------- 2.2 Financeiro: fuso e exercício ----------
describe("today() e dateOnly() no fuso da empresa", () => {
  const madrugadaUtc = new Date("2026-11-14T02:30:00Z"); // 23h30 do dia 13 em São Paulo

  it("o fuso padrão é America/Sao_Paulo", () => {
    expect(fusoAtual()).toBe("America/Sao_Paulo");
    expect(formatDate(today(madrugadaUtc))).toBe("13/11/2026");
  });

  it("com outro fuso, o dia muda conforme o relógio local", () => {
    expect(formatDate(today(madrugadaUtc, "UTC"))).toBe("14/11/2026");
    expect(formatDate(today(new Date("2026-11-14T16:00:00Z"), "Asia/Tokyo"))).toBe("15/11/2026");
    expect(today(madrugadaUtc, "UTC").toISOString()).toBe("2026-11-14T12:00:00.000Z");
  });

  it("definirFuso troca o fuso usado por padrão (cache em memória)", () => {
    try {
      definirFuso("UTC");
      expect(fusoAtual()).toBe("UTC");
      expect(formatDate(today(madrugadaUtc))).toBe("14/11/2026");
      expect(formatDate(dateOnly(madrugadaUtc))).toBe("14/11/2026");
    } finally {
      definirFuso("America/Sao_Paulo");
    }
    expect(formatDate(dateOnly(madrugadaUtc))).toBe("13/11/2026");
  });

  it("datas gravadas ao meio-dia UTC não mudam de dia", () => {
    const d = new Date("2026-03-01T12:00:00Z");
    for (const f of FUSOS.map((x) => x.id)) expect(dateOnly(d, f).toISOString()).toBe(d.toISOString());
  });

  it("fuso desconhecido é recusado", () => {
    expect(fusoValido("America/Sao_Paulo")).toBe(true);
    expect(fusoValido("Marte/Base_Alfa")).toBe(false);
    expect(() => definirFuso("Marte/Base_Alfa")).toThrow(/Fuso/);
  });
});

describe("exercício fiscal", () => {
  const d = (s: string) => new Date(`${s}T12:00:00Z`);
  it("início em janeiro: exercício é o ano civil", () => {
    expect(formatDate(inicioDoExercicio(1, d("2026-11-14")))).toBe("01/01/2026");
    expect(formatDate(fimDoExercicio(1, d("2026-11-14")))).toBe("31/12/2026");
  });

  it("início em abril: fim em 31 de março do ano seguinte, ou do mesmo ano antes de abril", () => {
    expect(formatDate(fimDoExercicio(4, d("2026-11-14")))).toBe("31/03/2027");
    expect(formatDate(inicioDoExercicio(4, d("2026-11-14")))).toBe("01/04/2026");
    expect(formatDate(fimDoExercicio(4, d("2026-02-15")))).toBe("31/03/2026");
    expect(formatDate(inicioDoExercicio(4, d("2026-02-15")))).toBe("01/04/2025");
  });

  it("início em março: fim no último dia de fevereiro (ano bissexto)", () => {
    expect(formatDate(fimDoExercicio(3, d("2027-06-01")))).toBe("29/02/2028");
  });
});

// ---------- 3.1 Moeda converte ----------
describe("converter(linhas, taxa)", () => {
  it("converte cada linha para centavos de real; a soma bate com o total convertido", () => {
    const r = converter([1000, 2000, 333], 5.4321);
    expect(r).toEqual([5432, 10864, 1809]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(Math.round(3333 * 5.4321));
  });

  it("a diferença de arredondamento vai para a maior linha", () => {
    // 50 + 1 + 1 = 52, mas o total 102 × 0,5 = 51
    expect(converter([100, 1, 1], 0.5)).toEqual([49, 1, 1]);
    expect(converter([1, 1, 100], 0.5)).toEqual([1, 1, 49]);
  });

  it("cotação 1 não muda nada; cotação zero ou negativa é recusada", () => {
    expect(converter([123, 456], 1)).toEqual([123, 456]);
    expect(() => converter([1], 0)).toThrow(/Cotação/);
    expect(() => converter([1], -2)).toThrow(/Cotação/);
  });

  it("converterDocumento leva o documento para reais e o lançamento continua fechando", () => {
    const doc = {
      id: "d1",
      type: "INVOICE" as const,
      contactId: "c1",
      number: "FAT-9",
      total: 3_333,
      lines: [
        { accountId: "rec", net: 1_000, taxAmount: 333 },
        { accountId: "rec", net: 2_000, taxAmount: 0 },
      ],
    };
    const brl = converterDocumento(doc, 5.4321);
    expect(brl.total).toBe(18_105);
    expect(brl.lines.map((l) => [l.net, l.taxAmount])).toEqual([[5_432, 1_809], [10_864, 0]]);
    const linhas = postDocument(brl, { receivable: "ar", payable: "ap", taxPayable: "tp", taxRecoverable: "tr" });
    expect(() => validateJournal(linhas)).not.toThrow();
    expect(linhas.find((l) => l.accountId === "ar")?.debit).toBe(18_105);
  });
});

describe("pagamento em moeda estrangeira", () => {
  const base = { bankAccountId: "banco", documentId: "d1", contactId: "c1", number: "FAT-9", fxAccountId: "fx" };
  const acc = { receivable: "ar", payable: "ap", taxPayable: "tp", taxRecoverable: "tr" };
  const conta = (ls: { accountId: string; debit: number; credit: number }[], id: string) => ls.find((l) => l.accountId === id);

  it("fatura de US$ 100 lançada a 5,00 e recebida a 5,20: ganho de R$ 20 na variação cambial", () => {
    const ls = pagamentoEmMoeda({ ...base, docType: "INVOICE", amount: 10_000, taxaDocumento: 5, taxaPagamento: 5.2 }, acc);
    expect(conta(ls, "banco")).toMatchObject({ debit: 52_000, credit: 0 });
    expect(conta(ls, "ar")).toMatchObject({ debit: 0, credit: 50_000 });
    expect(conta(ls, "fx")).toMatchObject({ debit: 0, credit: 2_000 });
    expect(() => validateJournal(ls)).not.toThrow();
  });

  it("conta a pagar lançada a 5,00 e paga a 5,30: perda de R$ 30", () => {
    const ls = pagamentoEmMoeda({ ...base, docType: "BILL", amount: 10_000, taxaDocumento: 5, taxaPagamento: 5.3 }, acc);
    expect(conta(ls, "ap")).toMatchObject({ debit: 50_000, credit: 0 });
    expect(conta(ls, "banco")).toMatchObject({ debit: 0, credit: 53_000 });
    expect(conta(ls, "fx")).toMatchObject({ debit: 3_000, credit: 0 });
  });

  it("mesma cotação: sem linha de variação; a baixa final fecha o saldo em reais", () => {
    expect(conta(pagamentoEmMoeda({ ...base, docType: "INVOICE", amount: 10_000, taxaDocumento: 5, taxaPagamento: 5 }, acc), "fx")).toBeUndefined();
    // Total convertido de 18.105; já baixados 9.052 numa parcela anterior: a última baixa leva 9.053.
    const ls = pagamentoEmMoeda({ ...base, docType: "INVOICE", amount: 1_667, taxaDocumento: 5.4321, taxaPagamento: 5.4321, baixaFinal: 18_105 - 9_052 }, acc);
    expect(conta(ls, "ar")?.credit).toBe(9_053);
  });

  it("formatarMoeda mostra o símbolo da moeda", () => {
    expect(formatarMoeda(123_456, "USD")).toMatch(/US\$\s?1\.234,56/);
    expect(formatarMoeda(123_456, "BRL")).toMatch(/R\$\s?1\.234,56/);
  });
});

// ---------- 3.2 Saldos de abertura ----------
describe("montarAbertura(saldos)", () => {
  const AJUSTE = "ajuste";
  it("diferença entre débitos e créditos vai para Ajuste de abertura", () => {
    const ls = montarAbertura(
      [
        { accountId: "banco", debit: 150_000, credit: 0 },
        { accountId: "moveis", debit: 80_000, credit: 0 },
        { accountId: "emprestimo", debit: 0, credit: 100_000 },
        { accountId: "capital", debit: 0, credit: 100_000 },
      ],
      AJUSTE,
    );
    expect(ls.find((l) => l.accountId === AJUSTE)).toMatchObject({ debit: 0, credit: 30_000 });
    expect(() => validateJournal(ls)).not.toThrow();
  });

  it("créditos maiores: o ajuste fica a débito; linhas zeradas somem; débito e crédito na mesma conta viram o líquido", () => {
    const ls = montarAbertura(
      [
        { accountId: "banco", debit: 10_000, credit: 0 },
        { accountId: "vazia", debit: 0, credit: 0 },
        { accountId: "cartao", debit: 1_000, credit: 6_000 },
        { accountId: "capital", debit: 0, credit: 20_000 },
      ],
      AJUSTE,
    );
    expect(ls.map((l) => l.accountId).sort()).toEqual(["ajuste", "banco", "capital", "cartao"]);
    expect(ls.find((l) => l.accountId === "cartao")).toMatchObject({ debit: 0, credit: 5_000 });
    expect(ls.find((l) => l.accountId === AJUSTE)).toMatchObject({ debit: 15_000, credit: 0 });
  });

  it("saldos que já fecham não geram ajuste; nada informado não gera linha", () => {
    const ls = montarAbertura([{ accountId: "banco", debit: 500, credit: 0 }, { accountId: "capital", debit: 0, credit: 500 }], AJUSTE);
    expect(ls.some((l) => l.accountId === AJUSTE)).toBe(false);
    expect(montarAbertura([{ accountId: "banco", debit: 0, credit: 0 }], AJUSTE)).toEqual([]);
  });

  it("só contas de balanço entram na grade", () => {
    expect(["BANK", "CURRENT_ASSET", "FIXED_ASSET", "CURRENT_LIABILITY", "LONG_TERM_LIABILITY", "EQUITY"].every(contaDeBalanco)).toBe(true);
    expect(["REVENUE", "EXPENSE", "DIRECT_COST", "OTHER_INCOME"].some(contaDeBalanco)).toBe(false);
  });
});

// ---------- 4.2 Aplicativos conectados ----------
describe("assinatura HMAC dos webhooks", () => {
  it("HMAC-SHA256 em hexadecimal, com o vetor conhecido", () => {
    expect(assinar("The quick brown fox jumps over the lazy dog", "key")).toBe("sha256=f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  });

  it("muda com o corpo e com o segredo", () => {
    const a = assinar('{"evento":"contato.criado"}', "s1");
    expect(assinar('{"evento":"contato.criado"}', "s2")).not.toBe(a);
    expect(assinar('{"evento":"contato.criado" }', "s1")).not.toBe(a);
  });
});

describe("eventos derivados da auditoria", () => {
  it("contato criado, documento aprovado, anulado e pagamento registrado", () => {
    expect(eventosDe({ entity: "Contact", entityId: "c1", action: "CREATE", after: { id: "c1", name: "X" } })).toEqual(["contato.criado"]);
    expect(eventosDe({ entity: "Contact", entityId: "c1", action: "UPDATE", before: { name: "X" }, after: { name: "Y" } })).toEqual([]);
    expect(eventosDe({ entity: "Document", entityId: "d1", action: "STATUS", before: { status: "DRAFT" }, after: { status: "AUTHORISED" } })).toEqual(["documento.aprovado"]);
    expect(eventosDe({ entity: "Document", entityId: "d1", action: "CREATE", before: null, after: { status: "AUTHORISED" } })).toEqual(["documento.aprovado"]);
    expect(eventosDe({ entity: "Document", entityId: "d1", action: "UPDATE", before: { status: "AUTHORISED" }, after: { status: "AUTHORISED" } })).toEqual([]);
    expect(eventosDe({ entity: "Document", entityId: "d1", action: "VOID", before: { status: "AUTHORISED" }, after: { status: "VOIDED" } })).toEqual(["documento.anulado"]);
    expect(eventosDe({ entity: "Payment", entityId: "p1", action: "CREATE", after: { id: "p1" } })).toEqual(["pagamento.registrado"]);
  });

  it("lê o token do cabeçalho Authorization: Bearer", () => {
    expect(lerBearer("Bearer abc_DEF-123")).toBe("abc_DEF-123");
    expect(lerBearer("bearer   xyz")).toBe("xyz");
    expect(lerBearer("Basic abc")).toBeNull();
    expect(lerBearer(null)).toBeNull();
  });
});

// ---------- Correção da revisão 3: webhook só para destino público ----------
describe("validarUrlWebhook e ipPrivado", () => {
  it("aceita https para host público", () => {
    expect(validarUrlWebhook("https://erp.exemplo.com/prumo")).toBeNull();
    expect(validarUrlWebhook("https://93.184.216.34/gancho")).toBeNull();
  });

  it("recusa esquema diferente de https, localhost, loopback, IP privado e link-local", () => {
    for (const url of [
      "http://erp.exemplo.com/prumo",
      "ftp://erp.exemplo.com",
      "https://localhost/x",
      "https://api.localhost/x",
      "https://127.0.0.1/x",
      "https://10.1.2.3/x",
      "https://172.16.0.1/x",
      "https://172.31.255.255/x",
      "https://192.168.0.10/x",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/x",
      "https://[fc00::1]/x",
      "https://[fd12:3456::1]/x",
      "https://[::ffff:10.0.0.1]/x",
      "https://0.0.0.0/x",
      "não é url",
    ])
      expect(validarUrlWebhook(url), url).toMatch(/URL/);
  });

  it("172.15 e 172.32 não são privados", () => {
    expect(ipPrivado("172.15.0.1")).toBe(false);
    expect(ipPrivado("172.32.0.1")).toBe(false);
    expect(ipPrivado("8.8.8.8")).toBe(false);
    expect(ipPrivado("2001:4860:4860::8888")).toBe(false);
  });

  it("com permissão para rede privada (WEBHOOK_PERMITIR_PRIVADO=1), aceita http e rede interna", () => {
    expect(validarUrlWebhook("http://localhost:4000/x", true)).toBeNull();
    expect(validarUrlWebhook("https://10.1.2.3/x", true)).toBeNull();
    expect(validarUrlWebhook("ftp://10.1.2.3/x", true)).toMatch(/URL/);
  });
});
