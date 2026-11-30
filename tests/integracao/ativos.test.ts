// Spec 09: ativo imobilizado gravando no banco.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { baixarAtivo, criarAtivoDaLinha, desfazerBaixa, desfazerUltimaRodada, registrarAtivos, rodarDepreciacao, salvarRascunho, type AtivoInput } from "@/lib/servicos/ativos";
import { createJournal, ledgerRows } from "@/lib/servicos/razao";
import { trialBalance } from "@/lib/contabil/relatorios";
import { baixarAtivoAcao, desfazerBaixaAcao, desfazerDepreciacaoAcao, importarAtivos, previaAtivos, registrarAtivosAcao, rodarDepreciacaoAcao, salvarAtivo, salvarInicioDepreciacao, salvarTipoAtivo } from "@/app/acoes/ativos";
import { previaDe } from "./previa";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(() => prisma.$disconnect());
beforeAll(() => comoUsuario("FINANCEIRO"));

const d = (s: string) => new Date(`${s}T12:00:00Z`);
const tipo = (name: string) => prisma.assetType.findUniqueOrThrow({ where: { name } });
const conta = (code: string) => prisma.account.findUniqueOrThrow({ where: { code } });
const ativo = (id: string) => prisma.asset.findUniqueOrThrow({ where: { id } });

describe("tipos de ativo no seed", () => {
  it("tem as taxas usuais da Receita e as contas do imobilizado", async () => {
    const taxas = Object.fromEntries((await prisma.assetType.findMany()).map((t) => [t.name, t.rate]));
    expect(taxas).toMatchObject({ Edificações: 4, "Máquinas e equipamentos": 10, "Móveis e utensílios": 10, Veículos: 20, "Computadores e periféricos": 20 });
    const comp = await tipo("Computadores e periféricos");
    expect(comp.assetAccountId).toBe((await conta("1.2.02")).id);
    expect(comp.accumulatedAccountId).toBe((await conta("1.2.09")).id);
    expect(comp.expenseAccountId).toBe((await conta("6.1.14")).id);
  });
});

describe("cadastro", () => {
  it("rascunho novo recebe número FA e os valores padrão do tipo", async () => {
    const comp = await tipo("Computadores e periféricos");
    const id = await salvarRascunho({ name: "Notebook de teste", typeId: comp.id, purchaseDate: d("2026-03-10"), purchasePrice: 650_000 });
    const a = await ativo(id);
    expect(a.number).toMatch(/^FA-\d{4}$/);
    expect(a).toMatchObject({ status: "DRAFT", method: comp.method, rate: 20, averaging: comp.averaging, purchasePrice: 650_000 });
  });

  it("o ativo pode mudar o padrão do tipo", async () => {
    const comp = await tipo("Computadores e periféricos");
    const id = await salvarRascunho({ name: "Servidor", typeId: comp.id, purchaseDate: d("2026-03-10"), purchasePrice: 900_000, method: "DECLINING_200", rate: null, lifeMonths: 48, averaging: "ACTUAL_DAYS" });
    expect(await ativo(id)).toMatchObject({ method: "DECLINING_200", rate: null, lifeMonths: 48, averaging: "ACTUAL_DAYS" });
  });

  it("registrar exige custo, data e tipo com contas, e não lança nada no razão", async () => {
    const semCusto = await salvarRascunho({ name: "Sem custo", typeId: (await tipo("Veículos")).id, purchaseDate: d("2026-03-10") });
    await expect(registrarAtivos([semCusto])).rejects.toThrow(/custo/i);
    const semTipo = await salvarRascunho({ name: "Sem tipo", purchaseDate: d("2026-03-10"), purchasePrice: 10_000 });
    await expect(registrarAtivos([semTipo])).rejects.toThrow(/tipo/i);
    const semData = await salvarRascunho({ name: "Sem data", typeId: (await tipo("Veículos")).id, purchasePrice: 10_000 });
    await expect(registrarAtivos([semData])).rejects.toThrow(/data/i);

    const antes = await prisma.journal.count();
    const ok = await salvarRascunho({ name: "Completo", typeId: (await tipo("Veículos")).id, purchaseDate: d("2026-03-10"), purchasePrice: 10_000 });
    await registrarAtivos([ok]);
    expect(await ativo(ok)).toMatchObject({ status: "REGISTERED" });
    expect((await ativo(ok)).startDate?.toISOString().slice(0, 10)).toBe("2026-03-10");
    expect(await prisma.journal.count()).toBe(antes);
  });

  it("residual maior que o custo é recusado", async () => {
    const id = await salvarRascunho({ name: "Residual alto", typeId: (await tipo("Veículos")).id, purchaseDate: d("2026-03-10"), purchasePrice: 10_000, residual: 20_000 });
    await expect(registrarAtivos([id])).rejects.toThrow(/residual/i);
  });
});

describe("registro em lote", () => {
  it("registra todos os rascunhos selecionados", async () => {
    const t = (await tipo("Móveis e utensílios")).id;
    const ids = await Promise.all(["Mesa", "Cadeira", "Armário"].map((name) => salvarRascunho({ name, typeId: t, purchaseDate: d("2026-04-01"), purchasePrice: 50_000 })));
    const fd = form({});
    ids.forEach((id) => fd.append("ids", id));
    const r = await registrarAtivosAcao(undefined, fd);
    expect(r?.ok).toBe("3 ativos registrados.");
    for (const id of ids) expect((await ativo(id)).status).toBe("REGISTERED");
  });

  it("com um rascunho incompleto não registra nenhum e diz qual falta", async () => {
    const t = (await tipo("Móveis e utensílios")).id;
    const bom = await salvarRascunho({ name: "Estante", typeId: t, purchaseDate: d("2026-04-01"), purchasePrice: 50_000 });
    const ruim = await salvarRascunho({ name: "Estante sem custo", typeId: t, purchaseDate: d("2026-04-01") });
    const numero = (await ativo(ruim)).number;
    await expect(registrarAtivos([bom, ruim])).rejects.toThrow(numero);
    expect((await ativo(bom)).status).toBe("DRAFT");
  });

  it("somente leitura não registra", async () => {
    const t = (await tipo("Móveis e utensílios")).id;
    const id = await salvarRascunho({ name: "Banco", typeId: t, purchaseDate: d("2026-04-01"), purchasePrice: 50_000 });
    await comoUsuario("LEITURA");
    try {
      const fd = form({});
      fd.append("ids", id);
      expect((await registrarAtivosAcao(undefined, fd))?.error).toMatch(/somente leitura/i);
      expect((await ativo(id)).status).toBe("DRAFT");
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("registrar como ativo a partir da conta a pagar", () => {
  const contaAPagar = async (status: "approve" | "draft", accountCode: string) => {
    const fornecedor = (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id;
    const accountId = (await conta(accountCode)).id;
    const id = await saveDocument(
      { type: "BILL", contactId: fornecedor, issueDate: d("2026-05-20"), dueDate: today(), taxMode: "NONE", lines: [{ description: "Notebook Pro 14", quantity: 2, unitPrice: 450_000, accountId }] },
      status,
      "Teste",
    );
    return prisma.documentLine.findFirstOrThrow({ where: { documentId: id } });
  };

  it("linha em conta de imobilizado vira rascunho com nome, valor, data e tipo da conta", async () => {
    const linha = await contaAPagar("approve", "1.2.02");
    const id = await criarAtivoDaLinha(linha.id);
    const a = await ativo(id);
    expect(a).toMatchObject({ status: "DRAFT", name: "Notebook Pro 14", purchasePrice: 900_000, sourceDocumentLineId: linha.id, typeId: (await tipo("Computadores e periféricos")).id });
    expect(a.purchaseDate?.toISOString().slice(0, 10)).toBe("2026-05-20");
    await expect(criarAtivoDaLinha(linha.id)).rejects.toThrow(a.number);
  });

  it("recusa linha fora do imobilizado e conta a pagar não aprovada", async () => {
    await expect(criarAtivoDaLinha((await contaAPagar("approve", "6.1.10")).id)).rejects.toThrow(/imobilizado/i);
    await expect(criarAtivoDaLinha((await contaAPagar("draft", "1.2.02")).id)).rejects.toThrow(/aprovada/i);
  });
});

/** Balancete de tudo que está efetivado: débito tem que ser igual a crédito. */
const balanceteFecha = async () => {
  const tb = trialBalance(await ledgerRows(), new Date("2100-01-01T12:00:00Z"));
  expect(tb.debit).toBe(tb.credit);
};

/** Ativo registrado com a compra lançada no razão (D imobilizado / C capital), como na vida real. */
const registrado = async (input: Omit<AtivoInput, "typeId"> & { tipo: string }) => {
  const { tipo: nome, ...resto } = input;
  const t = await tipo(nome);
  const id = await salvarRascunho({ ...resto, typeId: t.id });
  await registrarAtivos([id]);
  await createJournal(prisma, {
    date: input.purchaseDate!,
    narration: `Compra de ${input.name}`,
    sourceType: "MANUAL",
    lines: [
      { accountId: t.assetAccountId, debit: input.purchasePrice!, credit: 0 },
      { accountId: (await conta("3.1.01")).id, debit: 0, credit: input.purchasePrice! },
    ],
  });
  return ativo(id);
};

const entradas = (assetId: string) =>
  prisma.depreciationEntry.findMany({ where: { assetId, run: { status: "POSTED" } }, orderBy: { to: "asc" } }).then((es) =>
    es.map((e) => [e.from.toISOString().slice(0, 10), e.to.toISOString().slice(0, 10), e.amount]),
  );

describe("rodar e desfazer depreciação", () => {
  it("roda até o fim do mês, um lançamento por rodada, e desfaz só a última", async () => {
    const x = await registrado({ name: "Notebook rodada", tipo: "Computadores e periféricos", purchaseDate: d("2026-01-15"), purchasePrice: 1_200_000, method: "STRAIGHT_LINE", lifeMonths: 60, averaging: "FULL_MONTH" });

    const r1 = await rodarDepreciacao(d("2026-02-28"), "Teste");
    expect(await entradas(x.id)).toEqual([["2026-01-15", "2026-02-28", 40_000]]);
    expect((await ativo(x.id)).accumulated).toBe(40_000);
    const run1 = await prisma.depreciationRun.findUniqueOrThrow({ where: { id: r1.runId } });
    const j1 = await prisma.journal.findUniqueOrThrow({ where: { id: run1.journalId! }, include: { lines: true } });
    expect(j1).toMatchObject({ sourceType: "DEPRECIATION", sourceId: run1.id, status: "POSTED" });
    expect(j1.date.toISOString().slice(0, 10)).toBe("2026-02-28");
    const comp = await tipo("Computadores e periféricos");
    const debito = j1.lines.find((l) => l.accountId === comp.expenseAccountId && l.debit > 0)!;
    expect(debito.description).toContain(x.number);
    expect(j1.lines.reduce((t, l) => t + l.debit, 0)).toBe(r1.total);
    await balanceteFecha();

    await expect(rodarDepreciacao(d("2026-03-15"), "Teste")).rejects.toThrow(/fim de mês/i);
    const r2 = await rodarDepreciacao(d("2026-03-31"), "Teste");
    expect(await entradas(x.id)).toEqual([
      ["2026-01-15", "2026-02-28", 40_000],
      ["2026-03-01", "2026-03-31", 20_000],
    ]);
    await expect(rodarDepreciacao(d("2026-02-28"), "Teste")).rejects.toThrow(/31\/03\/2026/);

    await desfazerUltimaRodada("Teste");
    const run2 = await prisma.depreciationRun.findUniqueOrThrow({ where: { id: r2.runId } });
    expect(run2.status).toBe("ROLLED_BACK");
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: run2.journalId! } })).status).toBe("VOIDED");
    expect((await ativo(x.id)).accumulated).toBe(40_000);
    expect(await entradas(x.id)).toEqual([["2026-01-15", "2026-02-28", 40_000]]);
    expect((await prisma.depreciationRun.findUniqueOrThrow({ where: { id: r1.runId } })).status).toBe("POSTED");
    await balanceteFecha();

    await rodarDepreciacao(d("2026-03-31"), "Teste");
    expect((await ativo(x.id)).accumulated).toBe(60_000);
    await expect(rodarDepreciacao(d("2026-03-31"), "Teste")).rejects.toThrow(/nenhum ativo/i);
    await balanceteFecha();
  });

  it("começa na data de início da depreciação da empresa", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { assetStartDate: d("2026-04-01") } });
    try {
      const y = await registrado({ name: "Mesa antiga", tipo: "Móveis e utensílios", purchaseDate: d("2025-06-01"), purchasePrice: 1_200_000, method: "STRAIGHT_LINE", lifeMonths: 120, averaging: "FULL_MONTH" });
      await rodarDepreciacao(d("2026-04-30"), "Teste");
      expect(await entradas(y.id)).toEqual([["2026-04-01", "2026-04-30", 10_000]]);
    } finally {
      await prisma.company.update({ where: { id: "empresa" }, data: { assetStartDate: null } });
    }
  });

  it("somente leitura não roda depreciação", async () => {
    await comoUsuario("LEITURA");
    try {
      expect((await rodarDepreciacaoAcao(undefined, form({ ate: "2026-05-31" })))?.error).toMatch(/somente leitura/i);
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("baixar e vender", () => {
  const banco = () => prisma.bankAccount.findFirstOrThrow({ orderBy: { account: { code: "asc" } } });
  const sistema = async (systemKey: string) => (await prisma.account.findUniqueOrThrow({ where: { systemKey } })).id;
  const movel = (name: string, inicio = "2026-01-01") =>
    registrado({ name, tipo: "Móveis e utensílios", purchaseDate: d(inicio), purchasePrice: 1_000_000, method: "STRAIGHT_LINE", lifeMonths: 100, averaging: "FULL_MONTH" });

  it("vende com ganho depreciando antes até a data, e desfaz a baixa", async () => {
    const y = await movel("Mesa vendida");
    const b = await banco();
    await baixarAtivo({ id: y.id, date: d("2026-04-20"), price: 1_000_000, bankAccountId: b.id }, "Teste");

    const depois = await prisma.asset.findUniqueOrThrow({ where: { id: y.id }, include: { disposal: true } });
    expect(depois).toMatchObject({ status: "DISPOSED", accumulated: 40_000 });
    expect(depois.disposal).toMatchObject({ price: 1_000_000, gainLoss: 40_000, depreciation: 40_000, bankAccountId: b.id });
    const j = await prisma.journal.findUniqueOrThrow({ where: { id: depois.disposal!.journalId }, include: { lines: true } });
    expect(j).toMatchObject({ sourceType: "ASSET_DISPOSAL", sourceId: y.id, status: "POSTED" });
    expect(j.date.toISOString().slice(0, 10)).toBe("2026-04-20");
    const t = await tipo("Móveis e utensílios");
    const soma = (accountId: string, lado: "debit" | "credit") => j.lines.filter((l) => l.accountId === accountId).reduce((s, l) => s + l[lado], 0);
    expect(soma(t.expenseAccountId, "debit")).toBe(40_000);
    expect(soma(b.accountId, "debit")).toBe(1_000_000);
    expect(soma(t.assetAccountId, "credit")).toBe(1_000_000);
    expect(soma(await sistema("ASSET_GAIN"), "credit")).toBe(40_000);
    await balanceteFecha();

    await desfazerBaixa(y.id, "Teste");
    const volta = await prisma.asset.findUniqueOrThrow({ where: { id: y.id }, include: { disposal: true } });
    expect(volta).toMatchObject({ status: "REGISTERED", accumulated: 0, disposal: null });
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: j.id } })).status).toBe("VOIDED");
    await balanceteFecha();
  });

  it("baixa sem venda lança o valor contábil como perda", async () => {
    const z = await movel("Mesa quebrada");
    await baixarAtivo({ id: z.id, date: d("2026-04-30"), price: 0 }, "Teste");
    const disp = await prisma.assetDisposal.findUniqueOrThrow({ where: { assetId: z.id } });
    expect(disp.gainLoss).toBe(-(1_000_000 - 40_000));
    const j = await prisma.journal.findUniqueOrThrow({ where: { id: disp.journalId }, include: { lines: true } });
    expect(j.lines.filter((l) => l.debit > 0).map((l) => l.accountId)).toContain(await sistema("ASSET_LOSS"));
    await balanceteFecha();
  });

  it("venda exige conta bancária; não baixa rascunho nem ativo já baixado", async () => {
    const w = await movel("Mesa sem banco");
    await expect(baixarAtivo({ id: w.id, date: d("2026-04-30"), price: 500 }, "Teste")).rejects.toThrow(/conta bancária/i);
    const rascunho = await salvarRascunho({ name: "Rascunho", typeId: (await tipo("Veículos")).id, purchaseDate: d("2026-03-10"), purchasePrice: 10_000 });
    await expect(baixarAtivo({ id: rascunho, date: d("2026-04-30"), price: 0 }, "Teste")).rejects.toThrow(/registrados/i);
    await baixarAtivo({ id: w.id, date: d("2026-04-30"), price: 0 }, "Teste");
    await expect(baixarAtivo({ id: w.id, date: d("2026-04-30"), price: 0 }, "Teste")).rejects.toThrow(/registrados/i);
  });

  it("não baixa antes do que já foi depreciado e não desfaz rodada com ativo baixado", async () => {
    const v = await movel("Mesa da rodada", "2026-05-01");
    await rodarDepreciacao(d("2026-05-31"), "Teste");
    await expect(baixarAtivo({ id: v.id, date: d("2026-05-15"), price: 0 }, "Teste")).rejects.toThrow(/31\/05\/2026/);
    await baixarAtivo({ id: v.id, date: d("2026-06-10"), price: 0 }, "Teste");
    await expect(desfazerUltimaRodada("Teste")).rejects.toThrow(v.number);
    await desfazerBaixa(v.id, "Teste");
    await desfazerUltimaRodada("Teste");
    expect((await ativo(v.id)).accumulated).toBe(0);
    await balanceteFecha();
  });
});

describe("configuração: tipos de ativo e início da depreciação", () => {
  const campos = async (extra: Record<string, string> = {}) => ({
    name: "Instalações",
    assetAccountId: (await conta("1.2.03")).id,
    accumulatedAccountId: (await conta("1.2.09")).id,
    expenseAccountId: (await conta("6.1.14")).id,
    method: "STRAIGHT_LINE",
    rate: "10",
    lifeMonths: "",
    averaging: "ACTUAL_DAYS",
    ...extra,
  });

  it("administrador cria e altera tipo com contas e método", async () => {
    await comoUsuario("ADMIN");
    try {
      expect((await salvarTipoAtivo(undefined, form(await campos())))?.ok).toBe("Tipo de ativo salvo.");
      const t = await tipo("Instalações");
      expect(t).toMatchObject({ method: "STRAIGHT_LINE", rate: 10, lifeMonths: null, averaging: "ACTUAL_DAYS" });
      await salvarTipoAtivo(undefined, form(await campos({ id: t.id, rate: "", lifeMonths: "120", method: "DECLINING_150" })));
      expect(await tipo("Instalações")).toMatchObject({ method: "DECLINING_150", rate: null, lifeMonths: 120 });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });

  it("recusa contas do tipo errado e método sem vida útil nem taxa", async () => {
    await comoUsuario("ADMIN");
    try {
      const despesa = (await conta("6.1.14")).id;
      expect((await salvarTipoAtivo(undefined, form(await campos({ name: "Errado", assetAccountId: despesa }))))?.error).toMatch(/imobilizado/i);
      const imob = (await conta("1.2.01")).id;
      expect((await salvarTipoAtivo(undefined, form(await campos({ name: "Errado", expenseAccountId: imob }))))?.error).toMatch(/despesa/i);
      expect((await salvarTipoAtivo(undefined, form(await campos({ name: "Errado", rate: "" }))))?.error).toMatch(/vida útil ou taxa/i);
      expect(await prisma.assetType.findUnique({ where: { name: "Errado" } })).toBeNull();
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });

  it("só administrador altera tipos e a data de início", async () => {
    expect((await salvarTipoAtivo(undefined, form(await campos({ name: "Do financeiro" }))))?.error).toMatch(/administradores/i);
    expect((await salvarInicioDepreciacao(undefined, form({ assetStartDate: "2026-01-01" })))?.error).toMatch(/administradores/i);
  });

  it("administrador grava e limpa a data de início da depreciação", async () => {
    await comoUsuario("ADMIN");
    try {
      await salvarInicioDepreciacao(undefined, form({ assetStartDate: "01/01/2026" }));
      expect((await prisma.company.findFirstOrThrow()).assetStartDate?.toISOString().slice(0, 10)).toBe("2026-01-01");
      await salvarInicioDepreciacao(undefined, form({ assetStartDate: "" }));
      expect((await prisma.company.findFirstOrThrow()).assetStartDate).toBeNull();
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("tela de cadastro", () => {
  const campos = async (extra: Record<string, string> = {}) => ({
    name: "Projetor da sala",
    typeId: (await tipo("Computadores e periféricos")).id,
    purchaseDate: "2026-06-05",
    purchasePrice: "3.200,00",
    residual: "",
    method: "STRAIGHT_LINE",
    rate: "20",
    lifeMonths: "",
    averaging: "FULL_MONTH",
    ...extra,
  });

  it("salvar e registrar grava o ativo registrado e abre o detalhe", async () => {
    const destino = await destinoDoRedirect(salvarAtivo(undefined, form(await campos({ intent: "registrar" }))));
    const a = await ativo(destino.split("/").pop()!);
    expect(a).toMatchObject({ status: "REGISTERED", purchasePrice: 320_000, rate: 20 });
  });

  it("salvar e registrar sem custo não grava nem o rascunho", async () => {
    const antes = await prisma.asset.count();
    const r = await salvarAtivo(undefined, form(await campos({ name: "Projetor sem custo", purchasePrice: "", intent: "registrar" })));
    expect(r?.error).toMatch(/custo/i);
    expect(await prisma.asset.count()).toBe(antes);
  });
});

describe("datas de bloqueio", () => {
  const bloquear = (data: string | null) => prisma.company.update({ where: { id: "empresa" }, data: { lockDate: data ? d(data) : null } });

  it("não roda, não desfaz rodada e não desfaz baixa em período bloqueado", async () => {
    const t = await registrado({ name: "Mesa do bloqueio", tipo: "Móveis e utensílios", purchaseDate: d("2026-07-01"), purchasePrice: 1_000_000, method: "STRAIGHT_LINE", lifeMonths: 100, averaging: "FULL_MONTH" });
    const r = await rodarDepreciacao(d("2026-07-31"), "Teste");
    const run = await prisma.depreciationRun.findUniqueOrThrow({ where: { id: r.runId } });
    try {
      await bloquear("2026-07-31");
      await expect(desfazerUltimaRodada("Teste")).rejects.toThrow(/bloqueado até 31\/07\/2026/i);
      expect((await prisma.depreciationRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("POSTED");
      expect((await prisma.journal.findUniqueOrThrow({ where: { id: run.journalId! } })).status).toBe("POSTED");
      expect((await ativo(t.id)).accumulated).toBe(10_000);
      await expect(rodarDepreciacao(d("2026-07-31"), "Teste")).rejects.toThrow(/bloqueado/i);

      await bloquear(null);
      await baixarAtivo({ id: t.id, date: d("2026-08-10"), price: 0 }, "Teste");
      await bloquear("2026-08-31");
      await expect(desfazerBaixa(t.id, "Teste")).rejects.toThrow(/bloqueado até 31\/08\/2026/i);
      expect((await ativo(t.id)).status).toBe("DISPOSED");
    } finally {
      await bloquear(null);
    }
    await desfazerBaixa(t.id, "Teste");
    await desfazerUltimaRodada("Teste");
    await balanceteFecha();
  });
});

describe("auditoria", () => {
  const logs = (entity: string, entityId: string) => prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: [{ at: "asc" }, { id: "asc" }] });

  it("grava quem fez cada passo do ativo, com antes e depois", async () => {
    const fin = await comoUsuario("FINANCEIRO");
    const campos = {
      name: "Cofre auditado",
      typeId: (await tipo("Móveis e utensílios")).id,
      purchaseDate: "2026-09-01",
      purchasePrice: "1.200,00",
      method: "STRAIGHT_LINE",
      lifeMonths: "12",
      averaging: "FULL_MONTH",
    };
    const id = (await destinoDoRedirect(salvarAtivo(undefined, form({ ...campos, intent: "salvar" })))).split("/").pop()!;
    await destinoDoRedirect(salvarAtivo(undefined, form({ ...campos, id, name: "Cofre auditado 2", intent: "salvar" })));
    const fd = form({});
    fd.append("ids", id);
    await registrarAtivosAcao(undefined, fd);
    await createJournal(prisma, { date: d("2026-09-01"), narration: "Compra do cofre", sourceType: "MANUAL", lines: [{ accountId: (await conta("1.2.01")).id, debit: 120_000, credit: 0 }, { accountId: (await conta("3.1.01")).id, debit: 0, credit: 120_000 }] });
    expect((await rodarDepreciacaoAcao(undefined, form({ ate: "2026-09-30" })))?.ok).toMatch(/lançada/);
    expect((await desfazerDepreciacaoAcao(undefined, form({})))?.ok).toMatch(/desfeita/);
    expect((await baixarAtivoAcao(undefined, form({ id, date: "2026-10-05", price: "" })))?.ok).toMatch(/Baixa lançada/);
    expect((await desfazerBaixaAcao(undefined, form({ id })))?.ok).toMatch(/desfeita/);

    const l = await logs("Asset", id);
    expect(l.map((x) => x.action)).toEqual(["CREATE", "UPDATE", "STATUS", "UPDATE", "UPDATE", "STATUS", "STATUS"]);
    expect(l.every((x) => x.userName === fin!.name && x.userId === fin!.id)).toBe(true);
    expect(l[1].summary).toContain("name");
    expect(JSON.parse(l[1].before!).name).toBe("Cofre auditado");
    expect(JSON.parse(l[2].after!).status).toBe("REGISTERED");
    expect(l[3].summary).toMatch(/Depreciação até 30\/09\/2026/);
    expect(l[4].summary).toMatch(/desfeita/);
    expect(l[5].summary).toMatch(/Baixa em 05\/10\/2026/);
    expect(l[6].summary).toMatch(/Baixa desfeita/);

    const run = await prisma.depreciationRun.findFirstOrThrow({ where: { toDate: d("2026-09-30") }, orderBy: { createdAt: "desc" } });
    expect((await logs("DepreciationRun", run.id)).map((x) => x.action)).toEqual(["CREATE", "VOID"]);
  });

  it("grava tipo de ativo e data de início da depreciação", async () => {
    await comoUsuario("ADMIN");
    try {
      await salvarTipoAtivo(
        undefined,
        form({ name: "Ferramentas", assetAccountId: (await conta("1.2.03")).id, accumulatedAccountId: (await conta("1.2.09")).id, expenseAccountId: (await conta("6.1.14")).id, method: "STRAIGHT_LINE", rate: "15", averaging: "FULL_MONTH" }),
      );
      expect((await logs("AssetType", (await tipo("Ferramentas")).id)).map((x) => x.action)).toEqual(["CREATE"]);
      const daEmpresa = () => prisma.auditLog.count({ where: { entity: "Company", summary: { contains: "assetStartDate" } } });
      const antes = await daEmpresa();
      await salvarInicioDepreciacao(undefined, form({ assetStartDate: "2026-01-01" }));
      await salvarInicioDepreciacao(undefined, form({ assetStartDate: "" }));
      expect(await daEmpresa()).toBe(antes + 2);
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("importar CSV", () => {
  const arquivo = (texto: string) => {
    const fd = new FormData();
    fd.set("arquivo", new File([texto], "ativos.csv", { type: "text/csv" }));
    return fd;
  };
  const CABECALHO = "nome;número;tipo;data;custo;residual;método;taxa;vida;rateio;acumulada";
  const GALPAO = "Galpão importado;;Edificações;01/01/2020;500.000,00;;;;;;135.000,00";
  const SERVIDOR = "Servidor importado;FA-9001;computadores e periféricos;15/03/2026;8.000,00;;Saldo decrescente 200%;;60;Dias corridos;";
  const inicioEmpresa = (data: string | null) => prisma.company.update({ where: { id: "empresa" }, data: { assetStartDate: data ? d(data) : null } });

  it("prévia aponta erro por linha; confirmar com erro não grava nada", async () => {
    await inicioEmpresa("2026-10-01");
    try {
      const csv = [CABECALHO, GALPAO, SERVIDOR, "Torno;;Tornos;01/02/2026;10.000,00;;;;;;"].join("\n");
      const p = await previaDe(previaAtivos(undefined, arquivo(csv)));
      expect(p).toMatchObject({ total: 3, validas: 2 });
      expect(p.erros).toEqual([{ linha: 4, campo: "tipo", mensagem: "Tipo não encontrado: Tornos." }]);
      expect((await importarAtivos(undefined, arquivo(csv)))?.error).toMatch(/1 erro/);
      expect(await prisma.asset.count({ where: { name: { in: ["Galpão importado", "Servidor importado"] } } })).toBe(0);
    } finally {
      await inicioEmpresa(null);
    }
  });

  it("importa registrados, com a acumulada até a data de início, e a rodada continua dali", async () => {
    await inicioEmpresa("2026-10-01");
    try {
      const r = await importarAtivos(undefined, arquivo([CABECALHO, GALPAO, SERVIDOR].join("\n")));
      expect(r?.ok).toBe("2 ativos importados.");
      const galpao = await prisma.asset.findFirstOrThrow({ where: { name: "Galpão importado" } });
      expect(galpao).toMatchObject({ status: "REGISTERED", accumulated: 13_500_000, purchasePrice: 50_000_000, method: "STRAIGHT_LINE", rate: 4, typeId: (await tipo("Edificações")).id });
      expect(galpao.startDate?.toISOString().slice(0, 10)).toBe("2020-01-01");
      expect(galpao.number).toMatch(/^FA-\d{4}$/);
      const servidor = await prisma.asset.findUniqueOrThrow({ where: { number: "FA-9001" } });
      expect(servidor).toMatchObject({ status: "REGISTERED", method: "DECLINING_200", lifeMonths: 60, rate: null, averaging: "ACTUAL_DAYS", accumulated: 0 });
      expect((await prisma.auditLog.findFirstOrThrow({ where: { entity: "Asset", entityId: galpao.id } })).summary).toMatch(/Importado/);

      const rodada = await rodarDepreciacao(d("2026-10-31"), "Teste");
      expect(await entradas(galpao.id)).toEqual([["2026-10-01", "2026-10-31", 166_667]]);
      await desfazerUltimaRodada("Teste");
      expect((await prisma.depreciationRun.findUniqueOrThrow({ where: { id: rodada.runId } })).status).toBe("ROLLED_BACK");
    } finally {
      await inicioEmpresa(null);
    }
  });

  it("recusa número repetido, acumulada sem data de início e acumulada maior que o depreciável", async () => {
    const repetido = await previaDe(previaAtivos(undefined, arquivo([CABECALHO, "Outro servidor;FA-9001;Veículos;01/02/2026;10.000,00;;;;;;"].join("\n"))));
    expect(repetido.erros).toEqual([{ linha: 2, campo: "numero", mensagem: "Já existe o ativo FA-9001." }]);
    const semInicio = await previaDe(previaAtivos(undefined, arquivo([CABECALHO, "Prédio;;Edificações;01/01/2015;100.000,00;;;;;;10.000,00"].join("\n"))));
    expect(semInicio.erros[0]).toMatchObject({ linha: 2, campo: "acumulada", mensagem: expect.stringMatching(/data de início da depreciação/) });
    await inicioEmpresa("2026-10-01");
    try {
      const demais = await previaDe(previaAtivos(undefined, arquivo([CABECALHO, "Prédio;;Edificações;01/01/2015;100.000,00;20.000,00;;;;;90.000,00"].join("\n"))));
      expect(demais.erros[0]).toMatchObject({ linha: 2, campo: "acumulada", mensagem: expect.stringMatching(/depreciável/) });
    } finally {
      await inicioEmpresa(null);
    }
  });

  it("somente leitura não importa", async () => {
    await comoUsuario("LEITURA");
    try {
      await expect(previaDe(previaAtivos(undefined, arquivo([CABECALHO, GALPAO].join("\n"))))).rejects.toThrow(/somente leitura/i);
      expect((await importarAtivos(undefined, arquivo([CABECALHO, GALPAO].join("\n"))))?.error).toMatch(/somente leitura/i);
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});
