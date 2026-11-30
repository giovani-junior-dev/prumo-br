// Spec 05 (vendas): regras puras de faturas, orçamentos e cobrança.
import { describe, expect, it } from "vitest";
import { exportHref, filtroDocumentos } from "@/lib/documentos/filtro";

describe("V04: filtros só não enviadas e incluir anuladas", () => {
  it("por padrão a aba Todas esconde as anuladas", () => {
    const { where } = filtroDocumentos("INVOICE", {});
    expect(where.AND).toContainEqual({ status: { not: "VOIDED" } });
  });

  it("incluir anuladas mostra as anuladas na aba Todas", () => {
    const { where } = filtroDocumentos("INVOICE", { anuladas: "1" });
    expect(JSON.stringify(where)).not.toContain("VOIDED");
  });

  it("as outras abas não ganham o filtro de anuladas", () => {
    const { where } = filtroDocumentos("INVOICE", { aba: "pagas" });
    expect(JSON.stringify(where)).not.toContain("VOIDED");
  });

  it("só não enviadas: aprovadas e sem data de envio", () => {
    const { where } = filtroDocumentos("INVOICE", { aba: "todas", naoEnviadas: "1" });
    expect(where.AND).toContainEqual({ sentAt: null, status: "AUTHORISED" });
  });

  it("os filtros novos vão para a URL de exportar e a rota chega no mesmo where", () => {
    const sp = { aba: "todas", naoEnviadas: "1", anuladas: "1" };
    const params = Object.fromEntries(new URL(exportHref("INVOICE", sp), "http://x").searchParams);
    expect(params).toMatchObject({ naoEnviadas: "1", anuladas: "1" });
    expect(filtroDocumentos("INVOICE", params).where).toEqual(filtroDocumentos("INVOICE", sp).where);
  });
});

// ---------- Fase 2.1 ----------
import { COLUNAS_EDITOR, colunasVisiveis } from "@/lib/documentos/colunas-editor";

describe("V14: colunas do editor", () => {
  const opcionais = COLUNAS_EDITOR.filter((c) => !c.fixa).map((c) => c.chave);

  it("sem preferência salva, todas as colunas aparecem", () => {
    expect(colunasVisiveis(null)).toEqual(COLUNAS_EDITOR.map((c) => c.chave));
  });

  it("descrição, quantidade e preço são fixas e não somem", () => {
    expect(colunasVisiveis(["conta"])).toEqual(["descricao", "quantidade", "preco", "conta"]);
    expect(COLUNAS_EDITOR.filter((c) => c.fixa).map((c) => c.chave)).toEqual(["descricao", "quantidade", "preco"]);
  });

  it("ignora valores desconhecidos e preferência corrompida", () => {
    expect(colunasVisiveis(["xyz", "desconto"])).toEqual(["descricao", "quantidade", "preco", "desconto"]);
    expect(colunasVisiveis("não é lista")).toEqual(COLUNAS_EDITOR.map((c) => c.chave));
  });

  it("tem item, desconto, conta, alíquota, imposto, projeto e as duas categorias de rastreio", () => {
    expect(opcionais).toEqual(["item", "desconto", "conta", "aliquota", "imposto", "projeto", "rastreio1", "rastreio2"]);
  });
});

// ---------- Fase 2.5 ----------
import { datasDevidas, proximaData } from "@/lib/contabil/recorrencia";

describe("V10: proximaData", () => {
  const D = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d, 12));

  it("31/01 mensal cai no último dia de fevereiro e volta para 31 em março (regra do último dia)", () => {
    const fev = proximaData(D(2026, 1, 31), "MENSAL");
    expect(fev).toEqual(D(2026, 2, 28));
    expect(proximaData(fev, "MENSAL", 31)).toEqual(D(2026, 3, 31));
    expect(proximaData(fev, "MENSAL", "ULTIMO")).toEqual(D(2026, 3, 31));
    expect(proximaData(D(2028, 1, 31), "MENSAL")).toEqual(D(2028, 2, 29));
  });

  it("com o dia de referência, volta para ele; sem ele, o último dia do mês continua último (regra da spec 08)", () => {
    expect(proximaData(D(2026, 2, 28), "MENSAL", 28)).toEqual(D(2026, 3, 28));
    expect(proximaData(D(2026, 2, 28), "MENSAL")).toEqual(D(2026, 3, 31));
    expect(proximaData(D(2026, 1, 15), "MENSAL")).toEqual(D(2026, 2, 15));
    expect(proximaData(D(2026, 1, 30), "MENSAL", 30)).toEqual(D(2026, 2, 28));
    expect(proximaData(D(2026, 2, 28), "MENSAL", 30)).toEqual(D(2026, 3, 30));
  });

  it("semanal, bimestral, trimestral, semestral e anual", () => {
    expect(proximaData(D(2026, 12, 29), "SEMANAL")).toEqual(D(2027, 1, 5));
    expect(proximaData(D(2026, 12, 31), "BIMESTRAL")).toEqual(D(2027, 2, 28));
    expect(proximaData(D(2026, 11, 30), "TRIMESTRAL")).toEqual(D(2027, 2, 28));
    expect(proximaData(D(2026, 8, 31), "SEMESTRAL")).toEqual(D(2027, 2, 28));
    expect(proximaData(D(2028, 2, 29), "ANUAL")).toEqual(D(2029, 2, 28));
  });

  it("datas devidas: uma por período até hoje, sem passar do fim", () => {
    expect(datasDevidas(D(2026, 9, 30), "MENSAL", D(2026, 11, 14), { dia: 31 })).toEqual({ datas: [D(2026, 9, 30), D(2026, 10, 31)], proxima: D(2026, 11, 30) });
    expect(datasDevidas(D(2026, 9, 1), "MENSAL", D(2026, 11, 14), { fim: D(2026, 10, 15) }).datas).toEqual([D(2026, 9, 1), D(2026, 10, 1)]);
    expect(datasDevidas(D(2026, 12, 1), "MENSAL", D(2026, 11, 14)).datas).toEqual([]);
  });
});

// ---------- Fase 2.7 ----------
import { postDocument } from "@/lib/contabil/razao";

describe("X05: linha negativa (sinal descontado) no lançamento", () => {
  it("a linha negativa vira débito na conta dela e o lançamento fecha", () => {
    const acc = { receivable: "AR", payable: "AP", taxPayable: "TP", taxRecoverable: "TR" };
    const linhas = postDocument(
      {
        id: "d1",
        type: "INVOICE",
        contactId: "c1",
        number: "FAT-0009",
        total: 70_000,
        lines: [
          { accountId: "REC", net: 100_000, taxAmount: 0 },
          { accountId: "SINAL", net: -30_000, taxAmount: 0 },
        ],
      },
      acc,
    );
    expect(linhas.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ["AR", 70_000, 0],
      ["REC", 0, 100_000],
      ["SINAL", 30_000, 0],
    ]);
  });
});

// ---------- Fase 3.3 ----------
import { brCode, crc16, txidPix } from "@/lib/contabil/pix";
import { matchScore, suggestMatches } from "@/lib/contabil/conciliacao";

describe("V28: Pix estático (BR Code)", () => {
  it("CRC16-CCITT confere com o valor de verificação do padrão", () => {
    expect(crc16("123456789")).toBe("29B1");
  });

  it("gera o exemplo do manual do Banco Central, com o CRC certo", () => {
    expect(brCode({ chave: "123e4567-e12b-12d1-a456-426655440000", nome: "Fulano de Tal", cidade: "BRASILIA" })).toBe(
      "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D",
    );
  });

  it("com valor e txid; nome e cidade sem acento e cortados no limite", () => {
    const p = brCode({ chave: "financeiro@aurora.example", nome: "Aurora Serviços Digitais Ltda. Matriz", cidade: "São José dos Campos", valor: 123_456, txid: "FAT-0042" });
    expect(p).toContain("54071234.56");
    expect(p).toContain("5925Aurora Servicos Digitais ");
    expect(p).toContain("6015Sao Jose dos Ca62");
    expect(p).toContain("62110507FAT0042");
    expect(p.slice(-8, -4)).toBe("6304");
    expect(crc16(p.slice(0, -4))).toBe(p.slice(-4));
  });

  it("txid é o número da fatura sem símbolos", () => {
    expect(txidPix("FAT-0001")).toBe("FAT0001");
    expect(txidPix("---")).toBe("***");
  });


  it("conciliação: descrição do extrato com o txid ganha peso e passa à frente", () => {
    const d = new Date(Date.UTC(2026, 10, 10, 12));
    const docs = [
      { kind: "DOCUMENT" as const, id: "a", date: d, contactName: "Cliente A", reference: "FAT-0031", amount: 50_000 },
      { kind: "DOCUMENT" as const, id: "b", date: d, contactName: "Cliente B", reference: "FAT-0032", amount: 50_000 },
    ];
    const linha = { date: d, payee: "PIX RECEBIDO", reference: "", description: "Pagamento Pix txid FAT0032", amount: 50_000 };
    expect(suggestMatches(linha, docs)[0].id).toBe("b");
    expect(matchScore(linha, docs[1]) - matchScore({ ...linha, description: "" }, docs[1])).toBe(15);
  });
});

// ---------- Fase 4.1 ----------
import { montarExtrato } from "@/lib/contabil/cobranca";

describe("V08: montarExtrato", () => {
  const D = (m: number, d: number) => new Date(Date.UTC(2026, m - 1, d, 12));
  const movs = [
    { data: D(9, 20), numero: "FAT-0001", descricao: "Fatura", valor: 100_000 },
    { data: D(10, 5), numero: "FAT-0001", descricao: "Pagamento", valor: -60_000 },
    { data: D(10, 10), numero: "FAT-0002", descricao: "Fatura", valor: 50_000 },
    { data: D(10, 10), numero: "NC-0001", descricao: "Nota de crédito", valor: -5_000 },
    { data: D(11, 2), numero: "FAT-0003", descricao: "Fatura", valor: 20_000 },
  ];

  it("saldo inicial antes do período, saldo corrente nas linhas e saldo final", () => {
    const e = montarExtrato(movs, D(10, 1), D(10, 31));
    expect(e.saldoInicial).toBe(100_000);
    expect(e.linhas.map((l) => [l.numero, l.valor, l.saldo])).toEqual([
      ["FAT-0001", -60_000, 40_000],
      ["FAT-0002", 50_000, 90_000],
      ["NC-0001", -5_000, 85_000],
    ]);
    expect(e.saldoFinal).toBe(85_000);
  });

  it("ordena por data e mantém a ordem no mesmo dia; período vazio repete o saldo", () => {
    const e = montarExtrato([...movs].reverse(), D(9, 1), D(12, 31));
    expect(e.linhas.map((l) => l.numero)).toEqual(["FAT-0001", "FAT-0001", "NC-0001", "FAT-0002", "FAT-0003"]);
    expect(e.saldoFinal).toBe(105_000);
    expect(montarExtrato(movs, D(12, 1), D(12, 31))).toEqual({ saldoInicial: 105_000, linhas: [], saldoFinal: 105_000 });
  });
});

// ---------- Fase 4.2 ----------
import { lembreteDevido } from "@/lib/contabil/cobranca";

describe("V09: regra do lembrete", () => {
  const D = (m: number, d: number) => new Date(Date.UTC(2026, m - 1, d, 12));
  it("antes do vencimento (negativo) e depois (positivo), no dia certo", () => {
    expect(lembreteDevido(D(11, 17), -3, D(11, 14))).toBe(true);
    expect(lembreteDevido(D(11, 7), 7, D(11, 14))).toBe(true);
    expect(lembreteDevido(D(11, 18), -3, D(11, 14))).toBe(false);
  });
  it("atrasado sai até 3 dias depois, não mais", () => {
    expect(lembreteDevido(D(11, 4), 7, D(11, 14))).toBe(true);
    expect(lembreteDevido(D(11, 3), 7, D(11, 14))).toBe(false);
  });
});
