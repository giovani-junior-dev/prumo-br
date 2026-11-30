// Spec 06: produtos e estoque — categorias, importação, lista, movimentos e ajuste em massa.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import {
  anularAjusteAcao,
  criarCategoriaAcao,
  efetivarAjusteAcao,
  excluirAjusteAcao,
  excluirCategoriaAcao,
  importarProdutos,
  moverCategoriaAcao,
  previaProdutos,
  renomearCategoriaAcao,
  salvarAjusteAcao,
} from "@/app/acoes/produtos";
import { custoPadrao, custosPadrao, registrarMovimento } from "@/lib/servicos/estoque";
import { salvarItem } from "@/app/acoes/cadastros";
import { consultarProdutos } from "@/lib/servicos/produtos";
import { saveDocument, voidDocument, type DocumentInput } from "@/lib/servicos/documentos";
import { today } from "@/lib/contabil/datas";
import { previaDe } from "./previa";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(() => prisma.$disconnect());
beforeAll(() => comoUsuario("FINANCEIRO"));

const item = (code: string) => prisma.item.findUniqueOrThrow({ where: { code } });

describe("categorias de produtos [X01]", () => {
  it("cria, recusa nome repetido, renomeia e exclui deixando os itens sem categoria", async () => {
    expect(await criarCategoriaAcao(undefined, form({ name: "Papelaria" }))).toEqual({ ok: "Categoria Papelaria criada." });
    expect((await criarCategoriaAcao(undefined, form({ name: "Papelaria" })))?.error).toBe("Já existe a categoria Papelaria.");
    const cat = await prisma.itemCategory.findUniqueOrThrow({ where: { name: "Papelaria" } });

    const livro = await item("LIVRO");
    expect(await moverCategoriaAcao(undefined, form({ ids: livro.id, categoryId: cat.id }))).toEqual({ ok: "1 item(ns) movido(s) para Papelaria." });
    expect((await item("LIVRO")).categoryId).toBe(cat.id);

    expect(await renomearCategoriaAcao(undefined, form({ id: cat.id, name: "Livros e papelaria" }))).toEqual({ ok: "Categoria renomeada." });
    expect((await prisma.itemCategory.findUniqueOrThrow({ where: { id: cat.id } })).name).toBe("Livros e papelaria");

    expect(await excluirCategoriaAcao(undefined, form({ id: cat.id }))).toEqual({ ok: "Categoria excluída; 1 item(ns) ficaram sem categoria." });
    expect((await item("LIVRO")).categoryId).toBeNull();
    expect(await prisma.auditLog.count({ where: { entity: "ItemCategory", entityId: cat.id } })).toBe(3);
  });

  it("mover em massa vários itens e tirar a categoria", async () => {
    const cat = await prisma.itemCategory.create({ data: { name: "Massa" } });
    const ids = [(await item("LIVRO")).id, (await item("DEV-H")).id];
    const fd = form({ categoryId: cat.id });
    ids.forEach((id) => fd.append("ids", id));
    expect(await moverCategoriaAcao(undefined, fd)).toEqual({ ok: "2 item(ns) movido(s) para Massa." });
    expect(await prisma.item.count({ where: { categoryId: cat.id } })).toBe(2);
    const sem = form({ categoryId: "" });
    ids.forEach((id) => sem.append("ids", id));
    expect(await moverCategoriaAcao(undefined, sem)).toEqual({ ok: "2 item(ns) sem categoria." });
    expect(await prisma.item.count({ where: { categoryId: cat.id } })).toBe(0);
  });

  it("LEITURA não mexe em categorias", async () => {
    await comoUsuario("LEITURA");
    expect((await criarCategoriaAcao(undefined, form({ name: "Proibida" })))?.error).toBeTruthy();
    expect(await prisma.itemCategory.count({ where: { name: "Proibida" } })).toBe(0);
    await comoUsuario("FINANCEIRO");
  });
});

const arquivo = (texto: string) => {
  const fd = new FormData();
  fd.set("arquivo", new File([texto], "produtos.csv", { type: "text/csv" }));
  return fd;
};

describe("importar produtos [V31]", () => {
  it("importação atualiza por código e cria movimento de saldo inicial", async () => {
    const livroAntes = await item("LIVRO");
    const csv = [
      "código;nome;descrição;categoria;preço de custo;preço de venda;conta de venda;conta de compra;alíquota;rastreado;quantidade inicial",
      "livro;Livro (2ª edição);;Livros;10,00;55,00;;;;;7",
      "CAD-01;Caderno universitário;Caderno 10 matérias;Papelaria;12,50;24,90;4.1.02;5.1.02;;sim;30",
    ].join("\n");

    const previa = await previaDe(previaProdutos(undefined, arquivo(csv)));
    expect(previa).toMatchObject({ total: 2, validas: 2, erros: [] });
    expect(await prisma.item.count({ where: { code: "CAD-01" } })).toBe(0);

    const r = await importarProdutos(undefined, arquivo(csv));
    expect(r?.ok).toMatch(/1 item\(ns\) criado\(s\), 1 atualizado\(s\)/);

    const livro = await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" }, include: { category: true } });
    expect(livro).toMatchObject({ name: "Livro (2ª edição)", costPrice: 1_000, salePrice: 5_500, tracked: true, quantityOnHand: livroAntes.quantityOnHand });
    expect(livro.category?.name).toBe("Livros");

    const cad = await prisma.item.findUniqueOrThrow({ where: { code: "CAD-01" }, include: { category: true } });
    expect(cad).toMatchObject({ tracked: true, quantityOnHand: 30, costPrice: 1_250, description: "Caderno 10 matérias" });
    expect(cad.category?.name).toBe("Papelaria");
    const movs = await prisma.stockMovement.findMany({ where: { itemId: cad.id } });
    expect(movs).toMatchObject([{ quantity: 30, unitCost: 1_250, sourceType: "OPENING" }]);
    expect(await prisma.stockMovement.count({ where: { itemId: livro.id, sourceType: "OPENING" } })).toBe(0);
  });

  it("linha com conta inexistente ou quantidade em item sem estoque não grava nada", async () => {
    const csv = "codigo;nome;conta de venda;rastreado;quantidade inicial\nNOVO-1;Novo;9.9.99;;\nNOVO-2;Outro;;não;5";
    const previa = await previaDe(previaProdutos(undefined, arquivo(csv)));
    expect(previa.erros.map((e) => [e.linha, e.campo])).toEqual([
      [2, "conta_venda"],
      [3, "quantidade_inicial"],
    ]);
    expect((await importarProdutos(undefined, arquivo(csv)))?.error).toBe("O arquivo tem 2 erro(s). Corrija e envie de novo.");
    expect(await prisma.item.count({ where: { code: { in: ["NOVO-1", "NOVO-2"] } } })).toBe(0);
  });
});

describe("cadastro do item: quantidade inicial só na criação", () => {
  it("criar item com estoque grava o saldo inicial em movimento; editar não muda a quantidade", async () => {
    const novo = form({ code: "caneta-az", name: "Caneta azul", costPrice: "1,20", salePrice: "2,50", tracked: "on", quantityOnHand: "12" });
    expect(await destinoDoRedirect(salvarItem(undefined, novo))).toBe("/vendas/produtos");
    const caneta = await item("CANETA-AZ");
    expect(caneta.quantityOnHand).toBe(12);
    expect(await prisma.stockMovement.findMany({ where: { itemId: caneta.id } })).toMatchObject([{ quantity: 12, unitCost: 120, sourceType: "OPENING", note: "Saldo inicial" }]);

    const edicao = form({ id: caneta.id, code: "CANETA-AZ", name: "Caneta azul (cx)", tracked: "on", quantityOnHand: "99" });
    await destinoDoRedirect(salvarItem(undefined, edicao));
    expect(await item("CANETA-AZ")).toMatchObject({ name: "Caneta azul (cx)", quantityOnHand: 12 });
    expect(await prisma.stockMovement.count({ where: { itemId: caneta.id } })).toBe(1);
  });
});

describe("lista de produtos: ordem, filtro por categoria e página [X03]", () => {
  it("ordena por quantidade e por categoria, filtra pela categoria e pagina", async () => {
    const porQtd = await consultarProdutos({ status: "todos", ordem: "quantidade", dir: "desc" });
    const qtds = porQtd.itens.map((i) => i.quantityOnHand);
    expect(qtds).toEqual([...qtds].sort((a, b) => b - a));

    const livros = await prisma.itemCategory.findUniqueOrThrow({ where: { name: "Livros" } });
    const filtrada = await consultarProdutos({ categoria: livros.id });
    expect(filtrada.itens.map((i) => i.code)).toEqual(["LIVRO"]);
    expect(filtrada.total).toBe(1);

    const sem = await consultarProdutos({ categoria: "sem", status: "todos" });
    expect(sem.itens.every((i) => i.categoryId === null)).toBe(true);

    const porCategoria = await consultarProdutos({ status: "todos", ordem: "categoria", dir: "asc" });
    const nomes = porCategoria.itens.filter((i) => i.category).map((i) => i.category!.name);
    expect(nomes).toEqual([...nomes].sort((a, b) => a.localeCompare(b)));

    const ordemInvalida = await consultarProdutos({ ordem: "senha" });
    expect(ordemInvalida.lista).toMatchObject({ ordem: "codigo", dir: "asc" });
  });
});

const contatos = async () => ({
  cliente: (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id,
  fornecedor: (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id,
});

const doc = (type: DocumentInput["type"], contactId: string, itemId: string, quantity: number, unitPrice: number): DocumentInput => ({
  type,
  contactId,
  issueDate: today(),
  dueDate: today(),
  taxMode: "NONE",
  lines: [{ itemId, description: "Item", quantity, unitPrice }],
});

const movimentosDe = (sourceId: string) => prisma.stockMovement.findMany({ where: { sourceId }, orderBy: { createdAt: "asc" } });

describe("movimentos de estoque [X02]", () => {
  it("fatura aprovada grava saída com origem INVOICE e anular grava a volta (VOID)", async () => {
    const { cliente } = await contatos();
    const livro = await item("LIVRO");
    const id = await saveDocument(doc("INVOICE", cliente, livro.id, 3, 4_990), "approve", "Teste");
    expect(await movimentosDe(id)).toMatchObject([{ itemId: livro.id, quantity: -3, sourceType: "INVOICE" }]);
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand - 3);

    await voidDocument(id, "Teste");
    expect(await movimentosDe(id)).toMatchObject([{ quantity: -3, sourceType: "INVOICE" }, { quantity: 3, sourceType: "VOID" }]);
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand);
  });

  it("conta a pagar aprovada grava entrada com origem BILL e custo da linha", async () => {
    const { fornecedor } = await contatos();
    const livro = await item("LIVRO");
    const id = await saveDocument(doc("BILL", fornecedor, livro.id, 4, 1_100), "approve", "Teste");
    expect(await movimentosDe(id)).toMatchObject([{ quantity: 4, unitCost: 1_100, sourceType: "BILL" }]);
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand + 4);
    await voidDocument(id, "Teste");
    expect(await movimentosDe(id)).toMatchObject([{ quantity: 4 }, { quantity: -4, unitCost: 1_100, sourceType: "VOID" }]);
  });

  it("rascunho não movimenta; item sem controle de estoque também não", async () => {
    const { cliente } = await contatos();
    const dev = await item("DEV-H");
    const rascunho = await saveDocument(doc("INVOICE", cliente, (await item("LIVRO")).id, 1, 4_990), "draft", "Teste");
    expect(await movimentosDe(rascunho)).toEqual([]);
    const servico = await saveDocument(doc("INVOICE", cliente, dev.id, 2, 15_000), "approve", "Teste");
    expect(await movimentosDe(servico)).toEqual([]);
  });
});

const razaoDo = (sourceId: string) =>
  prisma.journal.findMany({ where: { sourceType: "STOCK_ADJUSTMENT", sourceId }, include: { lines: { include: { account: true }, orderBy: { debit: "desc" } } } });

describe("ajuste de estoque em massa [X02]", () => {
  it("ajuste efetivado mexe no estoque e no razão; anular desfaz", async () => {
    const livro = await item("LIVRO");
    const cad = await item("CAD-01");
    const fd = form({ date: "2026-11-10", reason: "Inventário de novembro", efetivar: "1" });
    fd.set(
      "linhas",
      JSON.stringify([
        { itemId: livro.id, quantityAfter: livro.quantityOnHand + 2, unitCost: 950 },
        { itemId: cad.id, quantityAfter: cad.quantityOnHand - 5, unitCost: 1_250 },
      ]),
    );
    expect(await destinoDoRedirect(salvarAjusteAcao(undefined, fd))).toBe("/vendas/produtos/ajustes?aba=efetivados");

    const adj = await prisma.stockAdjustment.findFirstOrThrow({ where: { reason: "Inventário de novembro" }, include: { lines: true } });
    expect(adj).toMatchObject({ status: "POSTED", number: "AJE-0001" });
    expect(adj.lines.find((l) => l.itemId === livro.id)).toMatchObject({ quantityBefore: livro.quantityOnHand, quantityAfter: livro.quantityOnHand + 2 });
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand + 2);
    expect((await item("CAD-01")).quantityOnHand).toBe(cad.quantityOnHand - 5);
    expect(await prisma.stockMovement.findMany({ where: { sourceId: adj.id }, orderBy: { quantity: "asc" } })).toMatchObject([
      { itemId: cad.id, quantity: -5, unitCost: 1_250, sourceType: "ADJUSTMENT" },
      { itemId: livro.id, quantity: 2, unitCost: 950, sourceType: "ADJUSTMENT" },
    ]);

    const [j] = await razaoDo(adj.id);
    expect(j.status).toBe("POSTED");
    expect(adj.journalId).toBe(j.id);
    const porConta = (code: string) => j.lines.filter((l) => l.account.code === code).reduce((s, l) => s + l.debit - l.credit, 0);
    expect(porConta("1.1.30")).toBe(1_900 - 6_250);
    expect(porConta("6.1.20")).toBe(6_250 - 1_900);
    expect((await prisma.account.findUniqueOrThrow({ where: { code: "6.1.20" } })).name).toBe("Ajustes de estoque");

    expect(await anularAjusteAcao(undefined, form({ id: adj.id }))).toEqual({ ok: "Ajuste anulado; estoque e lançamento desfeitos." });
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand);
    expect((await item("CAD-01")).quantityOnHand).toBe(cad.quantityOnHand);
    expect((await razaoDo(adj.id))[0].status).toBe("VOIDED");
    expect(await prisma.stockMovement.count({ where: { sourceId: adj.id, sourceType: "VOID" } })).toBe(2);
    expect((await prisma.stockAdjustment.findUniqueOrThrow({ where: { id: adj.id } })).status).toBe("VOIDED");
    expect((await anularAjusteAcao(undefined, form({ id: adj.id })))?.error).toBe("Só ajuste efetivado pode ser anulado.");
  });

  it("rascunho não mexe em nada; efetivar depois relê a quantidade atual", async () => {
    const livro = await item("LIVRO");
    const fd = form({ date: "2026-11-11", reason: "Rascunho de contagem" });
    fd.set("linhas", JSON.stringify([{ itemId: livro.id, quantityAfter: 20, unitCost: 950 }]));
    expect(await destinoDoRedirect(salvarAjusteAcao(undefined, fd))).toBe("/vendas/produtos/ajustes?aba=rascunhos");
    const adj = await prisma.stockAdjustment.findFirstOrThrow({ where: { reason: "Rascunho de contagem" } });
    expect(adj.status).toBe("DRAFT");
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand);

    await prisma.$transaction((tx) => registrarMovimento(tx, { itemId: livro.id, date: today(), quantity: 1, unitCost: 950, sourceType: "BILL", sourceId: "entre-rascunho-e-efetivar" }));
    expect(await efetivarAjusteAcao(undefined, form({ id: adj.id }))).toEqual({ ok: "Ajuste efetivado." });
    expect((await item("LIVRO")).quantityOnHand).toBe(20);
    const linha = await prisma.stockAdjustmentLine.findFirstOrThrow({ where: { adjustmentId: adj.id } });
    expect(linha.quantityBefore).toBe(livro.quantityOnHand + 1);
  });

  it("sem diferença não gera lançamento; rascunho pode ser excluído; LEITURA não ajusta", async () => {
    const livro = await item("LIVRO");
    const igual = form({ date: "2026-11-12", reason: "Conferência sem diferença", efetivar: "1" });
    igual.set("linhas", JSON.stringify([{ itemId: livro.id, quantityAfter: livro.quantityOnHand, unitCost: 950 }]));
    await destinoDoRedirect(salvarAjusteAcao(undefined, igual));
    const adj = await prisma.stockAdjustment.findFirstOrThrow({ where: { reason: "Conferência sem diferença" } });
    expect(adj).toMatchObject({ status: "POSTED", journalId: null });
    expect(await razaoDo(adj.id)).toEqual([]);

    const rascunho = form({ date: "2026-11-12", reason: "Para excluir" });
    rascunho.set("linhas", JSON.stringify([{ itemId: livro.id, quantityAfter: 1, unitCost: 950 }]));
    await destinoDoRedirect(salvarAjusteAcao(undefined, rascunho));
    const r = await prisma.stockAdjustment.findFirstOrThrow({ where: { reason: "Para excluir" } });
    expect(await excluirAjusteAcao(undefined, form({ id: r.id }))).toEqual({ ok: "Rascunho excluído." });
    expect(await prisma.stockAdjustment.count({ where: { id: r.id } })).toBe(0);

    await comoUsuario("LEITURA");
    expect((await salvarAjusteAcao(undefined, rascunho))?.error).toBeTruthy();
    await comoUsuario("FINANCEIRO");
  });

  it("custo padrão: custo médio das entradas; sem histórico, o preço de custo", async () => {
    const novo = await prisma.item.create({ data: { code: "MEDIO", name: "Custo médio", tracked: true, costPrice: 700 } });
    expect(await prisma.$transaction((tx) => custoPadrao(tx, novo.id))).toBe(700);
    await prisma.$transaction(async (tx) => {
      await registrarMovimento(tx, { itemId: novo.id, date: today(), quantity: 10, unitCost: 1_000, sourceType: "BILL", sourceId: "m1" });
      await registrarMovimento(tx, { itemId: novo.id, date: today(), quantity: 5, unitCost: 1_300, sourceType: "BILL", sourceId: "m2" });
      await registrarMovimento(tx, { itemId: novo.id, date: today(), quantity: -4, unitCost: 5_000, sourceType: "INVOICE", sourceId: "m3" });
    });
    expect(await prisma.$transaction((tx) => custoPadrao(tx, novo.id))).toBe(1_100);
    expect((await custosPadrao([{ id: novo.id, costPrice: 700 }])).get(novo.id)).toBe(1_100);
  });

  it("registrarMovimento grava o movimento, atualiza a quantidade e usa o custo médio quando não recebe custo", async () => {
    const livro = await item("LIVRO");
    const mov = await prisma.$transaction((tx) => registrarMovimento(tx, { itemId: livro.id, date: today(), quantity: -1, sourceType: "INVOICE", sourceId: "teste-direto" }));
    const esperado = await prisma.$transaction((tx) => custoPadrao(tx, livro.id));
    expect(mov).toMatchObject({ quantity: -1, unitCost: esperado, sourceId: "teste-direto" });
    expect((await item("LIVRO")).quantityOnHand).toBe(livro.quantityOnHand - 1);
  });
});
