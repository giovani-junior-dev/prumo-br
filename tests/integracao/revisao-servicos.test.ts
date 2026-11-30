// Spec 14, frente C: correções da revisão do PR #3 em serviços e rotinas (R17–R23).
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { confirmarContatos, previaContatos } from "@/app/acoes/contatos";
import { previaDe } from "./previa";
import { saveDocument } from "@/lib/servicos/documentos";
import { enviarDocumento, enviarEmMassa, enviarExtrato, enviarLembretes } from "@/lib/servicos/cobranca";
import { pdfDoDocumento } from "@/lib/documentos/pdf";
import { extratoToPdf } from "@/lib/documentos/extrato-pdf";
import { addDays, today } from "@/lib/contabil/datas";
import { gerarRecorrentes, salvarRecorrente } from "@/lib/servicos/lancamentos-recorrentes";
import { rodarVencidas, type ResultadoRotina, type Rotina } from "@/lib/agenda";
import { ROTINAS_VENDAS } from "@/lib/agenda/vendas";
import { reconcileAllByRule, reconcileByRule, reconcileCreate, reconcileMatch, reconcileTransfer } from "@/lib/servicos/banco";
import { salvarRegra } from "@/lib/servicos/regras-bancarias";
import { confirmarImportacao, previaImportacao } from "@/lib/importar/servidor";
import { configImportacaoFaturas } from "@/lib/vendas/importar";
import { conciliarTodasPorRegra } from "@/app/acoes/regras-bancarias";
import { comoUsuario, form } from "./sessao";

afterAll(() => prisma.$disconnect());

// F4: os geradores de PDF são os de verdade; um teste faz um deles falhar uma vez.
vi.mock("@/lib/documentos/pdf", async (original) => {
  const m = await original<typeof import("@/lib/documentos/pdf")>();
  return { ...m, pdfDoDocumento: vi.fn(m.pdfDoDocumento) };
});
vi.mock("@/lib/documentos/extrato-pdf", async (original) => {
  const m = await original<typeof import("@/lib/documentos/extrato-pdf")>();
  return { ...m, extratoToPdf: vi.fn(m.extratoToPdf) };
});

const NL = String.fromCharCode(10);
const arquivoCsv = (texto: string, nome = "arquivo.csv") => {
  const fd = new FormData();
  fd.set("arquivo", new File([texto], nome, { type: "text/csv" }));
  return fd;
};

describe("R17: importador de contatos e o homônimo", () => {
  const CAB = "nome;tipo;cpf/cnpj;e-mail;telefone;banco;agencia;conta;tipo_conta;tipo_pix;chave_pix";
  const CNPJ_B = "45.997.418/0001-53";
  const dados = (cnpj: string) => ({ document: cnpj, bankCode: "341", bankAgency: "0001", bankAccount: "11111-1", bankAccountType: "CC", pixKeyType: "CNPJ", pixKey: cnpj.replace(/\D/g, "") });
  const posto = (nome: string, cnpj: string) => prisma.contact.create({ data: { name: nome, isSupplier: true, ...dados(cnpj) } });

  it("linha com o nome de um contato e outro CPF/CNPJ é erro na linha e não troca documento, banco nem Pix", async () => {
    await comoUsuario("FINANCEIRO");
    const c = await posto("Posto Central R17", "77.201.017/0001-31");
    const arquivo = [CAB, `Posto Central R17;fornecedor;${CNPJ_B};;;001;9999;22222-2;CP;cnpj;${CNPJ_B}`].join("\n");
    const p = await previaDe(previaContatos(undefined, arquivoCsv(arquivo)));
    expect(p.validas).toBe(0);
    expect(p.erros).toEqual([{ linha: 2, campo: "documento", mensagem: expect.stringContaining("outro CPF/CNPJ") }]);
    expect(await confirmarContatos(undefined, arquivoCsv(arquivo))).toEqual({ error: "Nenhuma linha para importar." });
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject(dados("77.201.017/0001-31"));
    expect(await prisma.contact.count({ where: { name: "Posto Central R17" } })).toBe(1);
  });

  it("contato achado só pelo nome recebe os outros campos, mas documento, banco e Pix ficam como estão", async () => {
    await comoUsuario("FINANCEIRO");
    const c = await posto("Posto Norte R17", "77.201.018/0001-86");
    const arquivo = [CAB, "posto norte r17;;;;(11) 3333-0000;001;9999;22222-2;CP;email;golpe@exemplo.com"].join("\n");
    const p = await previaDe(previaContatos(undefined, arquivoCsv(arquivo)));
    expect(p.erros).toEqual([]);
    const r = await confirmarContatos(undefined, arquivoCsv(arquivo));
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ ...dados("77.201.018/0001-86"), phone: "(11) 3333-0000" });
    expect(r).toMatchObject({ ok: expect.stringContaining("1 atualizado(s)") });
    expect(r?.ok).toContain("documento, banco e Pix");
    expect(p.amostra[0].situacao).toContain("pelo nome");
  });

  it("achado pelo mesmo CPF/CNPJ continua atualizando banco e Pix", async () => {
    await comoUsuario("FINANCEIRO");
    const c = await posto("Posto Sul R17", "77.201.019/0001-20");
    const arquivo = [CAB, `Posto Sul R17;;77201019000120;;;001;9999;22222-2;CP;email;novo@exemplo.com`].join("\n");
    expect(await confirmarContatos(undefined, arquivoCsv(arquivo))).toMatchObject({ ok: expect.stringContaining("1 atualizado(s)") });
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ document: "77.201.019/0001-20", bankCode: "001", bankAgency: "9999", bankAccount: "22222-2", bankAccountType: "CP", pixKeyType: "EMAIL", pixKey: "novo@exemplo.com" });
  });

  it("F3: nome com 2 ou mais contatos e sem CPF/CNPJ que desempate é erro na linha", async () => {
    await comoUsuario("FINANCEIRO");
    const a = await prisma.contact.create({ data: { name: "Homônimo F3", isSupplier: true, document: "77.201.021/0001-08", email: "a@exemplo.com" } });
    const b = await prisma.contact.create({ data: { name: "homônimo f3", isSupplier: true, document: "77.201.022/0001-44", email: "b@exemplo.com" } });
    const arquivo = ["nome;e-mail", "Homônimo F3;golpe@exemplo.com"].join(NL);
    const r = await confirmarContatos(undefined, arquivoCsv(arquivo));
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: a.id } })).email).toBe("a@exemplo.com");
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: b.id } })).email).toBe("b@exemplo.com");
    expect(r).toEqual({ error: "Nenhuma linha para importar." });
    const p = await previaDe(previaContatos(undefined, arquivoCsv(arquivo)));
    expect(p.erros).toEqual([{ linha: 2, campo: "nome", mensagem: 'Há 2 contatos com o nome "Homônimo F3": informe o CPF/CNPJ para escolher qual atualizar.' }]);
    // com o CPF/CNPJ de um deles, atualiza só esse
    expect(await confirmarContatos(undefined, arquivoCsv(["nome;cpf/cnpj;e-mail", "Homônimo F3;77201022000144;novo@exemplo.com"].join(NL)))).toMatchObject({ ok: expect.stringContaining("1 atualizado(s)") });
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: b.id } })).email).toBe("novo@exemplo.com");
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: a.id } })).email).toBe("a@exemplo.com");
  });

  it("G1: homônimos e um CPF/CNPJ que não confere com nenhum deles: a mensagem diz isso", async () => {
    await comoUsuario("FINANCEIRO");
    await prisma.contact.create({ data: { name: "Homônimo G1", isSupplier: true } });
    await prisma.contact.create({ data: { name: "homônimo g1", isSupplier: true, document: "77.201.023/0001-99" } });
    const p = await previaDe(previaContatos(undefined, arquivoCsv(["nome;cpf/cnpj", "Homônimo G1;77.201.024/0001-33"].join(NL))));
    expect(p.erros).toEqual([
      { linha: 2, campo: "documento", mensagem: 'O CPF/CNPJ 77.201.024/0001-33 não confere com nenhum dos 2 contatos com o nome "Homônimo G1". Confira o documento ou use outro nome.' },
    ]);
  });
});

describe("R18: e-mail inválido não derruba a cobrança nem deixa PDF órfão", () => {
  const pasta = mkdtempSync(path.join(tmpdir(), "prumo-r18-"));
  let doSeed: string[] = [];
  beforeAll(async () => {
    process.env.STORAGE_DIR = pasta;
    doSeed = (await prisma.reminderRule.findMany({ where: { active: true } })).map((r) => r.id);
    await prisma.reminderRule.updateMany({ where: { id: { in: doSeed } }, data: { active: false } });
  });
  afterAll(async () => {
    await prisma.reminderRule.updateMany({ where: { id: { in: doSeed } }, data: { active: true } });
    delete process.env.STORAGE_DIR;
    rmSync(pasta, { recursive: true, force: true });
  });
  const HOJE = today();
  const pdfs = () => (existsSync(path.join(pasta, "emails")) ? readdirSync(path.join(pasta, "emails")).length : 0);
  // Regra com prazo que nenhum outro teste usa: só as faturas deste bloco caem nela.
  const DIAS = 377;
  const fatura = async (email: string, dueDate = addDays(HOJE, -DIAS)) => {
    const c = await prisma.contact.create({ data: { name: `Cliente R18 ${Math.random()}`, isCustomer: true, email } });
    return saveDocument({ type: "INVOICE", contactId: c.id, issueDate: addDays(dueDate, -30), dueDate, taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 10_000 }] }, "approve", "Teste");
  };
  const mensagens = (id: string) => prisma.emailMessage.count({ where: { relatedType: "Document", relatedId: id } });

  it("o importador de contatos recusa o e-mail que a caixa de saída recusaria", async () => {
    await comoUsuario("FINANCEIRO");
    const emails = ["joão@empresa.com.br", "fin@empresa.c", "contato@empresa.com.br."];
    const arquivo = ["nome;e-mail", ...emails.map((e, i) => `Contato R18 ${i};${e}`)].join("\n");
    const p = await previaDe(previaContatos(undefined, arquivoCsv(arquivo)));
    expect(p.validas).toBe(0);
    expect(p.erros.map((e) => e.campo)).toEqual(["email", "email", "email"]);
  });

  it("lembretes: a fatura com e-mail inválido registra o motivo e as outras saem; sem PDF órfão", async () => {
    const r = await prisma.reminderRule.create({ data: { days: DIAS, templateKey: "REMINDER_1" } });
    const ruim = await fatura("fin@empresa.c");
    const boa = await fatura("cobranca@cliente.example");
    const antes = pdfs();
    await enviarLembretes(HOJE);
    expect(await mensagens(boa)).toBe(1);
    expect(await mensagens(ruim)).toBe(0);
    expect(await prisma.history.findMany({ where: { documentId: ruim, action: "Lembrete não enviado" }, select: { detail: true } })).toEqual([{ detail: expect.stringContaining("fin@empresa.c") }]);
    expect(pdfs() - antes).toBe(1);
    // a rodada seguinte tenta de novo, sem repetir o mesmo aviso no histórico
    await enviarLembretes(HOJE);
    expect(await prisma.history.count({ where: { documentId: ruim, action: "Lembrete não enviado" } })).toBe(1);
    expect(pdfs() - antes).toBe(1);
    await prisma.reminderRule.update({ where: { id: r.id }, data: { active: false } });
  });

  it("envio em massa: um erro registra o motivo e o laço segue; sem PDF órfão", async () => {
    const ruim = await fatura("contato@empresa.com.br.");
    const boa = await fatura("cobranca@cliente.example");
    const antes = pdfs();
    const r = await enviarEmMassa([ruim, boa], "Teste", "http://localhost:3000");
    expect(r).toMatchObject({ enviadas: 1, ignoradas: 0, falhas: [expect.stringContaining("contato@empresa.com.br.")] });
    expect(await mensagens(boa)).toBe(1);
    expect(await prisma.history.count({ where: { documentId: ruim, action: "Não enviada" } })).toBe(1);
    expect(pdfs() - antes).toBe(1);
  });

  it("F4: PDF que falha ao ser gerado não deixa pasta vazia no storage", async () => {
    const id = await fatura("cobranca@cliente.example");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
    const antes = pdfs();
    vi.mocked(pdfDoDocumento).mockRejectedValueOnce(new Error("PDF falhou"));
    await expect(enviarDocumento({ documentId: id, to: "cobranca@cliente.example", subject: "Fatura", body: "Segue", anexarPdf: true, incluirLink: false }, "Teste")).rejects.toThrow("PDF falhou");
    vi.mocked(extratoToPdf).mockRejectedValueOnce(new Error("PDF do extrato falhou"));
    await expect(enviarExtrato({ contactId: doc.contactId, tipo: "ABERTO", inicio: HOJE, fim: HOJE }, "Teste")).rejects.toThrow("PDF do extrato falhou");
    expect(pdfs()).toBe(antes);
  });

  it("F1: a rotina faturas:lembretes fica com ERRO e o motivo quando um lembrete não sai", async () => {
    const r = await prisma.reminderRule.create({ data: { days: 411, templateKey: "REMINDER_1" } });
    await fatura("fin@empresa.c", addDays(HOJE, -411));
    const rotina = ROTINAS_VENDAS.find((x) => x.chave === "faturas:lembretes")!;
    try {
      await expect(rotina.rodar(new Date())).rejects.toThrow(/fin@empresa\.c: E-mail do destinatário inválido\./);
    } finally {
      await prisma.reminderRule.update({ where: { id: r.id }, data: { active: false } });
    }
  });
});

describe("R19: lançamentos recorrentes com erro em um modelo", () => {
  const dia = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d, 12));
  const modelo = async (narration: string, inicio: Date) => {
    const despesa = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE", systemKey: null, archived: false } });
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    return salvarRecorrente({
      narration,
      frequency: "MENSAL",
      nextRunDate: inicio,
      endDate: null,
      autoPost: true,
      lines: [
        { accountId: despesa.id, debit: 10_000, credit: 0, description: narration },
        { accountId: lucros.id, debit: 0, credit: 10_000, description: narration },
      ],
    });
  };

  it("modelo em período bloqueado registra o erro e os outros seguem", async () => {
    const empresa = await prisma.company.findFirstOrThrow();
    const bloqueado = await modelo("R19 em período bloqueado", dia(2020, 1, 10));
    const livre = await modelo("R19 em período aberto", dia(2021, 1, 10));
    await prisma.company.update({ where: { id: empresa.id }, data: { lockDate: dia(2020, 6, 30) } });
    try {
      const r = await gerarRecorrentes(dia(2021, 1, 31));
      expect(r.erros).toEqual([expect.stringMatching(/^R19 em período bloqueado: Período bloqueado até 30\/06\/2020/)]);
      expect(await prisma.journal.count({ where: { sourceId: livre.id } })).toBe(1);
      expect(await prisma.journal.count({ where: { sourceId: bloqueado.id } })).toBe(0);
      expect((await prisma.recurringJournal.findUniqueOrThrow({ where: { id: bloqueado.id } })).nextRunDate).toEqual(dia(2020, 1, 10));
    } finally {
      await prisma.company.update({ where: { id: empresa.id }, data: { lockDate: empresa.lockDate } });
      await prisma.recurringJournal.updateMany({ where: { id: { in: [bloqueado.id, livre.id] } }, data: { active: false } });
    }
  });
});

describe("R20: trava da agenda no instante real", () => {
  it("rotina que começa depois de outras lentas segura a trava: outro processo recebe OCUPADA", async () => {
    const chave = `r20:${Date.now()}`;
    let outroProcesso: ResultadoRotina[] = [];
    const rotina: Rotina = {
      chave,
      titulo: "R20",
      async rodar() {
        // enquanto esta roda, outro processo (npm run agenda) tenta a mesma rotina agora
        if (!outroProcesso.length) outroProcesso = await rodarVencidas(new Date(), [rotina]);
      },
    };
    // a rodada começou 20 min atrás e as rotinas anteriores demoraram (a trava dura 10 min)
    const [r] = await rodarVencidas(new Date(Date.now() - 20 * 60_000), [rotina]);
    expect(r.status).toBe("OK");
    expect(outroProcesso.map((x) => x.status)).toEqual(["OCUPADA"]);
    await prisma.jobRun.delete({ where: { key: chave } });
  });
});

describe("R21 e R23: conciliação", () => {
  const bancos: { id: string; accountId: string }[] = [];
  afterAll(async () => {
    // Os bancos daqui saem no fim: outros arquivos contam as contas bancárias do seed mínimo.
    const contas = bancos.map((b) => b.accountId);
    const ids = bancos.map((b) => b.id);
    const journals = (await prisma.journalLine.findMany({ where: { accountId: { in: contas } }, select: { journalId: true } })).map((l) => l.journalId);
    await prisma.payment.deleteMany({ where: { journalId: { in: journals } } });
    await prisma.statementLine.deleteMany({ where: { OR: [{ bankAccountId: { in: ids } }, { journalId: { in: journals } }] } });
    await prisma.journal.deleteMany({ where: { id: { in: journals } } });
    await prisma.bankRule.deleteMany({ where: { OR: [{ bankAccountId: { in: ids } }, { transferBankAccountId: { in: ids } }] } });
    await prisma.bankAccount.deleteMany({ where: { id: { in: ids } } });
    await prisma.account.deleteMany({ where: { id: { in: contas } } });
  });
  const novoBanco = async () => {
    const n = bancos.length + 1;
    const a = await prisma.account.create({ data: { code: `1.1.8${n}`, name: `Banco R21 ${n}`, type: "BANK", bankAccount: { create: { bankName: "Banco", agency: "0001", number: `R21-${n}` } } }, include: { bankAccount: true } });
    bancos.push({ id: a.bankAccount!.id, accountId: a.id });
    return a.bankAccount!;
  };
  const despesa = () => prisma.account.findFirstOrThrow({ where: { type: "EXPENSE", systemKey: null, archived: false } });
  const linha = (bankAccountId: string, payee: string, amount: number) => prisma.statementLine.create({ data: { bankAccountId, date: today(), payee, amount } });
  const lancamentosDa = (lineId: string) => prisma.journal.count({ where: { sourceId: lineId, status: "POSTED" } });
  const doisCliques = async (clique: () => Promise<unknown>) => {
    const r = await Promise.allSettled([clique(), clique()]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toBe("Esta linha já foi conciliada.");
  };

  it("Criar: o segundo clique recebe erro e não cria lançamento", async () => {
    const b = await novoBanco();
    const l = await linha(b.id, "Tarifa R21", -1_590);
    const d = await despesa();
    await doisCliques(() => reconcileCreate(l.id, { accountId: d.id, description: "Tarifa" }));
    expect(await lancamentosDa(l.id)).toBe(1);
  });

  it("pela regra: o segundo clique recebe erro e não cria lançamento", async () => {
    const b = await novoBanco();
    const d = await despesa();
    await salvarRegra({ name: "IOF R21", kind: "SPEND", bankAccountId: b.id, matchMode: "ANY", conditions: [{ campo: "favorecido", op: "comeca", valor: "iof" }], contactId: null, reference: "", lines: [{ accountId: d.id, descricao: "IOF", percentual: 100 }], transferBankAccountId: null });
    const l = await linha(b.id, "IOF R21", -45);
    await doisCliques(() => reconcileByRule(l.id));
    expect(await lancamentosDa(l.id)).toBe(1);
  });

  it("transferência: o segundo clique recebe erro e não cria lançamento", async () => {
    const b = await novoBanco();
    const outro = await novoBanco();
    const l = await linha(b.id, "TED R21", -25_000);
    await doisCliques(() => reconcileTransfer(l.id, outro.id));
    expect(await lancamentosDa(l.id)).toBe(1);
  });

  it("R23: OK para todas concilia só as linhas mostradas na tela (busca q)", async () => {
    await comoUsuario("FINANCEIRO");
    const b = await novoBanco();
    const d = await despesa();
    await salvarRegra({ name: "IOF R23", kind: "SPEND", bankAccountId: b.id, matchMode: "ANY", conditions: [{ campo: "favorecido", op: "comeca", valor: "iof" }], contactId: null, reference: "", lines: [{ accountId: d.id, descricao: "IOF", percentual: 100 }], transferBankAccountId: null });
    const diario = await linha(b.id, "IOF diário", -12);
    const adicional = await linha(b.id, "IOF adicional", -30);
    // a tela, filtrada por "diário", mostra só a primeira e manda o id dela
    expect(await conciliarTodasPorRegra(undefined, form({ bankId: b.id, ids: diario.id }))).toEqual({ ok: "1 linha(s) conciliada(s) pelas regras." });
    expect((await prisma.statementLine.findUniqueOrThrow({ where: { id: diario.id } })).status).toBe("RECONCILED");
    expect((await prisma.statementLine.findUniqueOrThrow({ where: { id: adicional.id } })).status).toBe("UNRECONCILED");
  });

  it("F2: OK para todas pula a linha que outro já conciliou e segue com o lote", async () => {
    const b = await novoBanco();
    const d = await despesa();
    await salvarRegra({ name: "IOF F2", kind: "SPEND", bankAccountId: b.id, matchMode: "ANY", conditions: [{ campo: "favorecido", op: "comeca", valor: "iof" }], contactId: null, reference: "", lines: [{ accountId: d.id, descricao: "IOF", percentual: 100 }], transferBankAccountId: null });
    const lote = async (prefixo: string) => {
      const ls = [];
      for (let i = 0; i < 4; i++) ls.push(await linha(b.id, `IOF ${prefixo}${i}`, -10 - i));
      return ls;
    };
    // dois "OK para todas" ao mesmo tempo: os dois terminam e cada linha tem um lançamento
    const a = await lote("a");
    const r = await Promise.allSettled([reconcileAllByRule(b.id, a.map((l) => l.id)), reconcileAllByRule(b.id, a.map((l) => l.id))]);
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
    const [r1, r2] = r.map((x) => (x as PromiseFulfilledResult<{ conciliadas: number; jaConciliadas: number }>).value);
    expect(r1.conciliadas + r2.conciliadas).toBe(4);
    for (const l of a) expect(await lancamentosDa(l.id)).toBe(1);
    // "OK para todas" junto com o clique manual numa das linhas
    const m = await lote("m");
    const r3 = await Promise.allSettled([reconcileAllByRule(b.id, m.map((l) => l.id)), reconcileCreate(m[0].id, { accountId: d.id, description: "manual" })]);
    expect(r3[0].status).toBe("fulfilled");
    for (const l of m) expect(await lancamentosDa(l.id)).toBe(1);
    // duplo envio pela tela: o segundo responde sem erro
    await comoUsuario("FINANCEIRO");
    const t = await lote("t");
    const fd = () => form({ bankId: b.id, ids: t.map((l) => l.id).join(",") });
    expect(await conciliarTodasPorRegra(undefined, fd())).toEqual({ ok: "4 linha(s) conciliada(s) pelas regras." });
    expect(await conciliarTodasPorRegra(undefined, fd())).toEqual({ ok: "0 linha(s) conciliada(s) pelas regras; 4 já estavam conciliadas." });
  });

  it("com documento: o segundo clique recebe erro e não registra outro pagamento", async () => {
    const b = await novoBanco();
    const c = await prisma.contact.create({ data: { name: "Cliente R21", isCustomer: true } });
    const fatura = await saveDocument({ type: "INVOICE", contactId: c.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 10_000 }] }, "approve", "Teste");
    const l = await linha(b.id, "Cliente R21", 4_000);
    await doisCliques(() => reconcileMatch(l.id, "DOCUMENT", fatura, "Teste"));
    expect(await prisma.payment.count({ where: { documentId: fatura } })).toBe(1);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: fatura } })).amountDue).toBe(6_000);
  });
});

describe("R22: importação de faturas com cabeçalho divergente e homônimos", () => {
  it("linhas do mesmo número com emissão, vencimento, moeda ou referência diferentes são erro", async () => {
    await comoUsuario("FINANCEIRO");
    await prisma.contact.create({ data: { name: "Cliente R22", isCustomer: true } });
    const csv = [
      "numero;contato;emissao;vencimento;referencia;descricao;quantidade;preco;moeda",
      "R22-001;Cliente R22;01/11/2026;30/11/2026;PED-1;A;1;10,00;BRL",
      "R22-001;Cliente R22;02/11/2026;30/11/2026;PED-1;B;1;10,00;BRL",
      "R22-002;Cliente R22;01/11/2026;30/11/2026;PED-2;A;1;10,00;",
      "R22-002;Cliente R22;01/11/2026;15/12/2026;PED-3;B;1;10,00;brl",
      "R22-003;Cliente R22;01/11/2026;30/11/2026;PED-4;A;1;10,00;",
      "R22-003;Cliente R22;01/11/2026;30/11/2026;PED-4;B;1;10,00;USD",
    ].join("\n");
    const p = await previaImportacao(arquivoCsv(csv), await configImportacaoFaturas("DRAFT"));
    expect(p.erros).toEqual(
      expect.arrayContaining([
        { linha: 3, campo: "emissao", mensagem: "As linhas de R22-001 têm emissão diferente." },
        { linha: 5, campo: "vencimento", mensagem: "As linhas de R22-002 têm vencimento diferente." },
        { linha: 5, campo: "referencia", mensagem: "As linhas de R22-002 têm referência diferente." },
        { linha: 7, campo: "moeda", mensagem: "As linhas de R22-003 têm moeda diferente." },
      ]),
    );
    expect(p.erros.filter((e) => e.linha === 5).map((e) => e.campo)).not.toContain("moeda"); // vazio é BRL
    expect(await confirmarImportacao(arquivoCsv(csv), await configImportacaoFaturas("DRAFT"))).toMatchObject({ error: expect.stringContaining("erro(s)") });
    expect(await prisma.document.count({ where: { number: { startsWith: "R22-" } } })).toBe(0);
  });

  it("contato homônimo sem documento que desempate é erro; pelo CPF/CNPJ vale", async () => {
    await comoUsuario("FINANCEIRO");
    await prisma.contact.create({ data: { name: "Homônimo R22", isCustomer: true } });
    const outro = await prisma.contact.create({ data: { name: "homônimo r22", isCustomer: true, document: "77.201.020/0001-55" } });
    const csv = (contato: string) => ["numero;contato;emissao;descricao;quantidade;preco", `R22-H;${contato};01/11/2026;Serviço;1;10,00`].join("\n");
    const p = await previaImportacao(arquivoCsv(csv("Homônimo R22")), await configImportacaoFaturas("DRAFT"));
    expect(p.erros).toEqual([{ linha: 2, campo: "contato", mensagem: 'Há 2 contatos com o nome "Homônimo R22": use o CPF/CNPJ na coluna contato.' }]);
    expect(await confirmarImportacao(arquivoCsv(csv("77.201.020/0001-55")), await configImportacaoFaturas("DRAFT"))).toMatchObject({ ok: expect.stringContaining("0 contato(s) criado(s)") });
    expect((await prisma.document.findFirstOrThrow({ where: { number: "R22-H" } })).contactId).toBe(outro.id);
  });
});
