// Spec 14, frente D (interface): o que as páginas entregam ao cliente. Os testes chamam a página
// (server component) e olham a árvore de elementos devolvida: chaves, props e botões. O que só
// aparece com o React no navegador está em scripts/roteiros/spec14d.mjs.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Link from "next/link";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { criarLote, enviarComprovantesDoLote, marcarLoteEnviado } from "@/lib/servicos/compras";
import { reconcileMatch } from "@/lib/servicos/banco";
import { ActionButton } from "@/components/ui/form";
import { comoUsuario } from "./sessao";
import { doTipo, elementos, ocorrencias, textoDe } from "./arvore";

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  await prisma.$disconnect();
});

let seq = 0;
const marca = () => `RevD${++seq}-${Date.now().toString(36)}`;

describe("R26: ajuste de estoque reinicia a grade ao trocar de categoria", () => {
  it("a grade de cada categoria é outro componente (chave pela categoria)", async () => {
    const { default: NovoAjuste } = await import("@/app/(app)/vendas/produtos/ajustes/novo/page");
    const { GradeAjuste } = await import("@/app/(app)/vendas/produtos/ajustes/novo/grade");
    const [a, b] = await Promise.all([1, 2].map(async () => {
      const m = marca();
      const c = await prisma.itemCategory.create({ data: { name: `Categoria ${m}` } });
      await prisma.item.create({ data: { code: m.toUpperCase(), name: `Item ${m}`, tracked: true, categoryId: c.id, costPrice: 1_000 } });
      return c;
    }));
    const grade = async (categoria: string) => {
      const [g] = doTipo(await NovoAjuste({ searchParams: Promise.resolve({ categoria }) }), GradeAjuste);
      return g;
    };
    const [ga, gb, todas] = [await grade(a.id), await grade(b.id), await grade("")];
    expect(ga.key).not.toBeNull();
    expect(new Set([ga.key, gb.key, todas.key]).size).toBe(3);
  });
});

describe("R27: ações sugeridas do fluxo de caixa", () => {
  // As listas mostram só 8 itens e o banco de teste tem contas de outros arquivos: o detalhe de cada item
  // (link, chave) está em tests/fluxo-itens.test.ts; aqui, a página inteira.
  it("nenhum link aponta para lançamento manual e cada lista tem chaves únicas", async () => {
    const { default: Fluxo } = await import("@/app/(app)/relatorios/fluxo-de-caixa/page");
    const m = marca();
    const manual = await prisma.cashflowItem.create({ data: { date: today(), description: `Saída manual ${m}`, amount: -900_000_000, recurring: true, frequency: "SEMANAL" } });
    try {
      const arvore = await Fluxo({ searchParams: Promise.resolve({ dias: "30" }) });
      expect(doTipo(arvore, Link).filter((l) => String(l.props.href).includes(manual.id))).toEqual([]);
      for (const ul of elementos(arvore, (e) => e.type === "ul")) {
        const chaves = elementos(ul.props.children, (e) => e.type === "li").map((li) => li.key);
        expect(new Set(chaves).size).toBe(chaves.length);
      }
    } finally {
      await prisma.cashflowItem.delete({ where: { id: manual.id } });
    }
  });
});

// ---------- Pagamentos em lote ----------
const banco = () => prisma.bankAccount.findFirstOrThrow({ orderBy: { account: { code: "asc" } } });

/** Lote com uma conta a pagar por fornecedor (todos com e-mail). Devolve o lote e os pagamentos. */
async function loteCom(valores: number[]) {
  const ids: string[] = [];
  for (const v of valores) {
    const m = marca();
    const f = await prisma.contact.create({ data: { name: `Fornecedor ${m}`, isSupplier: true, email: `${m.toLowerCase()}@exemplo.com` } });
    ids.push(await saveDocument({ type: "BILL", contactId: f.id, issueDate: today(), dueDate: addDays(today(), 5), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: v }] }, "approve", "Teste"));
  }
  const loteId = await criarLote({ bankAccountId: (await banco()).id, date: today(), reference: "", itens: ids.map((documentId, i) => ({ documentId, amount: valores[i] })) }, "Teste");
  const pagamentos = await prisma.payment.findMany({ where: { batchId: loteId }, include: { document: true }, orderBy: { amount: "asc" } });
  return { loteId, pagamentos };
}

/** Grava o retorno do banco com a situação de cada pagamento (como importarRetornoDoLote grava). */
async function retorno(loteId: string, situacoes: { paymentId: string; status: "CONFIRMED" | "PENDING" }[]) {
  const r = await prisma.batchReturn.create({ data: { batchId: loteId, fileName: "retorno.ret", hash: marca(), userName: "Teste" } });
  for (const x of situacoes) {
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: x.paymentId }, include: { document: true } });
    await prisma.batchReturnItem.create({ data: { returnId: r.id, batchId: loteId, documentId: p.documentId, paymentId: p.id, seuNumero: p.document.number, amount: p.amount, status: x.status } });
  }
}

const avisos = (loteId: string) => prisma.emailMessage.findMany({ where: { relatedType: "BatchPayment", relatedId: loteId } });

describe("R28: comprovantes só de lote enviado com pagamento confirmado", () => {
  it("lote em aberto: recusa e não enfileira e-mail", async () => {
    const { loteId } = await loteCom([1_010]);
    await expect(enviarComprovantesDoLote(loteId, "Teste")).rejects.toThrow("enviado ao banco");
    expect(await avisos(loteId)).toEqual([]);
  });

  it("lote enviado sem confirmação do banco: recusa", async () => {
    const { loteId, pagamentos } = await loteCom([1_020]);
    await marcarLoteEnviado(loteId, "Teste");
    await retorno(loteId, [{ paymentId: pagamentos[0].id, status: "PENDING" }]);
    await expect(enviarComprovantesDoLote(loteId, "Teste")).rejects.toThrow("confirmado pelo banco");
    expect(await avisos(loteId)).toEqual([]);
  });

  it("lote enviado: só o pagamento confirmado no último retorno ganha comprovante", async () => {
    const { loteId, pagamentos } = await loteCom([1_030, 2_030]);
    await marcarLoteEnviado(loteId, "Teste");
    await retorno(loteId, [{ paymentId: pagamentos[0].id, status: "PENDING" }, { paymentId: pagamentos[1].id, status: "PENDING" }]);
    await retorno(loteId, [{ paymentId: pagamentos[0].id, status: "CONFIRMED" }]);
    expect(await enviarComprovantesDoLote(loteId, "Teste")).toEqual({ enviados: 1, semEmail: 0 });
    const [m] = await avisos(loteId);
    expect(m.text).toContain("R$ 10,30");
    expect(m.text).not.toContain("R$ 20,30");
  });

  it("lote conciliado com o extrato: todos os pagamentos estão confirmados", async () => {
    const { loteId } = await loteCom([1_040, 2_040]);
    const linha = await prisma.statementLine.create({ data: { bankAccountId: (await banco()).id, date: today(), payee: "Débito do lote", amount: -3_080 } });
    await reconcileMatch(linha.id, "BATCH", loteId, "Teste");
    expect(await enviarComprovantesDoLote(loteId, "Teste")).toEqual({ enviados: 2, semEmail: 0 });
  });

  it("a tela só mostra o botão no lote com pagamento confirmado, e ele pede confirmação", async () => {
    const { default: Lote } = await import("@/app/(app)/compras/pagamentos-em-lote/[id]/page");
    const { comprovantesDoLoteAcao } = await import("@/app/acoes/compras");
    const botao = async (id: string) => doTipo(await Lote({ params: Promise.resolve({ id }) }), ActionButton).find((b) => b.props.action === comprovantesDoLoteAcao);
    const aberto = await loteCom([1_050]);
    expect(await botao(aberto.loteId)).toBeUndefined();
    const enviado = await loteCom([1_060]);
    await marcarLoteEnviado(enviado.loteId, "Teste");
    expect(await botao(enviado.loteId)).toBeUndefined();
    await retorno(enviado.loteId, [{ paymentId: enviado.pagamentos[0].id, status: "CONFIRMED" }]);
    expect((await botao(enviado.loteId))?.props.confirm).toBeTruthy();
  });
});

describe("R30: ações que mudam o lote pedem confirmação", () => {
  it('"Marcar como enviado" tem confirmação', async () => {
    const { default: Lote } = await import("@/app/(app)/compras/pagamentos-em-lote/[id]/page");
    const { loteEnviadoAcao } = await import("@/app/acoes/compras");
    const { loteId } = await loteCom([1_070]);
    const botao = doTipo(await Lote({ params: Promise.resolve({ id: loteId }) }), ActionButton).find((b) => b.props.action === loteEnviadoAcao);
    expect(botao).toBeDefined();
    expect(botao?.props.confirm).toBeTruthy();
  });
});

describe("R31: seleção em massa limpa ao trocar página, aba, filtro ou ordem", () => {
  const consultas = [{}, { pagina: "2" }, { aba: "clientes" }, { q: "a" }, { ordem: "nome", dir: "asc" }];

  it("contatos: a tabela é outro componente para cada consulta", async () => {
    const { default: Contatos } = await import("@/app/(app)/contatos/page");
    const { ContactTable } = await import("@/app/(app)/contatos/tabela");
    const chaves: (string | null | undefined)[] = [];
    for (const sp of consultas) chaves.push(doTipo(await Contatos({ searchParams: Promise.resolve(sp) }), ContactTable)[0]?.key);
    expect(chaves).not.toContain(null);
    expect(new Set(chaves).size).toBe(consultas.length);
  });

  it("produtos: a tabela é outro componente para cada consulta", async () => {
    const { default: Produtos } = await import("@/app/(app)/vendas/produtos/page");
    const { TabelaProdutos } = await import("@/app/(app)/vendas/produtos/tabela");
    const consultasProdutos = [{}, { pagina: "2" }, { status: "inativos" }, { q: "a" }, { ordem: "code", dir: "asc" }];
    const chaves: (string | null | undefined)[] = [];
    for (const sp of consultasProdutos) chaves.push(doTipo(await Produtos({ searchParams: Promise.resolve(sp) }), TabelaProdutos)[0]?.key);
    expect(chaves).not.toContain(null);
    expect(new Set(chaves).size).toBe(consultasProdutos.length);
  });

  it("a mesma consulta mantém a tabela (a ação em massa revalida sem limpar a mensagem)", async () => {
    const { default: Contatos } = await import("@/app/(app)/contatos/page");
    const { ContactTable } = await import("@/app/(app)/contatos/tabela");
    const chave = async () => doTipo(await Contatos({ searchParams: Promise.resolve({ aba: "clientes", pagina: "2" }) }), ContactTable)[0]?.key;
    expect(await chave()).toBe(await chave());
  });
});

describe("R32: prévia da regra bancária", () => {
  it("traz só linhas não conciliadas, de cada banco, para a tela filtrar pelo banco escolhido", async () => {
    const { default: RegraPage } = await import("@/app/(app)/contabilidade/bancos/regras/[id]/page");
    const { RegraEditor } = await import("@/components/banco/regra-editor");
    const [a, b] = await prisma.bankAccount.findMany({ orderBy: { account: { code: "asc" } }, take: 2 });
    const m = marca();
    // Linha antiga do banco B: fica fora das 10 mais recentes de todos os bancos juntos.
    const antiga = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: addDays(today(), -400), payee: `Antiga B ${m}`, amount: -200 } });
    for (let i = 0; i < 12; i++) await prisma.statementLine.create({ data: { bankAccountId: a.id, date: today(), payee: `Recente A ${m} ${i}`, amount: -300 } });
    // A mais recente de todas, já conciliada.
    const conciliada = await prisma.statementLine.create({ data: { bankAccountId: a.id, date: today(), payee: `Conciliada ${m}`, amount: -100, status: "RECONCILED" } });
    const [editor] = doTipo(await RegraPage({ params: Promise.resolve({ id: "nova" }), searchParams: Promise.resolve({}) }), RegraEditor);
    const previa: { id: string; bankAccountId: string }[] = editor.props.previa;
    expect(previa.map((p) => p.id)).not.toContain(conciliada.id);
    expect(previa.map((p) => p.id)).toContain(antiga.id);
    const estados = await prisma.statementLine.findMany({ where: { id: { in: previa.map((p) => p.id) } }, select: { status: true } });
    expect(new Set(estados.map((e) => e.status))).toEqual(new Set(["UNRECONCILED"]));
  });
});

describe("R37: relatório com parâmetro repetido na URL", () => {
  it.each([
    ["balanco", { data: ["2026-01-31", "2026-02-28"] }],
    ["razao", { inicio: ["2026-01-01", "2026-02-01"], fim: "2026-03-31" }],
    ["contas-a-pagar", { data: ["2026-01-31", "2026-02-28"] }],
    ["excecoes", { limite: ["10", "20"] }],
  ])("%s: usa o primeiro valor em vez de quebrar a página", async (slug, sp) => {
    const { default: Relatorio } = await import("@/app/(app)/relatorios/[slug]/page");
    await expect(Relatorio({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(sp) })).resolves.toBeTruthy();
  });
});

describe("R34: caixa de documentos", () => {
  /** Pasta nova com 30 arquivos na caixa; devolve a árvore da página aberta nela. */
  async function caixaCom30() {
    const { default: Documentos } = await import("@/app/(app)/contabilidade/documentos/page");
    const m = marca();
    const pasta = `Pasta ${m}`;
    await prisma.attachment.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({ ownerType: "Inbox", fileName: `caixa-${m}-${i}.pdf`, mime: "application/pdf", size: 10, sha256: "0", path: "2026/11/" + i.toString(16).padStart(32, "0"), status: "INBOX", folder: pasta, uploadedBy: "Teste" })),
    });
    return { m, arvore: await Documentos({ searchParams: Promise.resolve({ aba: "pastas", pasta }) }) };
  }

  it("pagina os arquivos (25 por página) e mostra o total", async () => {
    const { Paginacao } = await import("@/components/listas/paginacao");
    const { m, arvore } = await caixaCom30();
    expect(elementos(arvore, (e) => e.type === "tr" && textoDe(e).includes(`caixa-${m}-`))).toHaveLength(25);
    expect(doTipo(arvore, Paginacao)[0]?.props.total).toBe(30);
  });

  it("manda as listas dos diálogos (fornecedores, clientes, contas, registros) uma vez só, não uma por arquivo", async () => {
    const fornecedor = await prisma.contact.create({ data: { name: `Fornecedor ${marca()}`, isSupplier: true, isCustomer: true } });
    const { arvore } = await caixaCom30();
    expect(ocorrencias(arvore, fornecedor.id)).toBe(2); // uma na lista de fornecedores, uma na de clientes
  });
});

describe("R33: prévia do importador passa por acao()", () => {
  const vazio = () => {
    const fd = new FormData();
    fd.set("arquivo", new File([], "vazio.csv", { type: "text/csv" }));
    return fd;
  };
  const grande = () => {
    const fd = new FormData();
    fd.set("arquivo", new File(["a".repeat(5 * 1024 * 1024 + 1)], "grande.csv", { type: "text/csv" }));
    return fd;
  };

  it("arquivo vazio e arquivo maior que 5 MB voltam como mensagem, não como exceção (o build de produção troca o texto da exceção)", async () => {
    const acoes = [
      (await import("@/app/acoes/contatos")).previaContatos,
      (await import("@/app/acoes/produtos")).previaProdutos,
      (await import("@/app/acoes/vendas")).previaFaturas,
      (await import("@/app/acoes/compras")).previaContas,
      (await import("@/app/acoes/ativos")).previaAtivos,
      (await import("@/app/acoes/lancamentos")).previaImportacaoLancamentos,
    ];
    for (const previa of acoes) {
      await expect(previa(undefined, vazio())).resolves.toEqual({ error: "Escolha um arquivo CSV." });
      await expect(previa(undefined, grande())).resolves.toEqual({ error: "Arquivo maior que 5 MB." });
    }
  });

  it("plano de contas (só ADMIN): a falta de permissão também volta como mensagem", async () => {
    const { previaPlanoDeContas } = await import("@/app/acoes/contabilidade");
    const r = await previaPlanoDeContas(undefined, vazio());
    expect(r).toMatchObject({ error: expect.any(String) });
  });
});

// ---------- Revisão (1ª rodada) ----------
describe("F1: importar CSV do orçamento tem limite próprio de 5 MB", () => {
  it("arquivo maior que 5 MB é recusado com a mensagem", async () => {
    const { importarOrcamentoCsv } = await import("@/app/acoes/orcamento");
    const b = await prisma.budget.create({ data: { name: `Orçamento ${marca()}`, year: 2032 } });
    const fd = new FormData();
    fd.set("id", b.id);
    fd.set("arquivo", new File([`conta;nome;${"a".repeat(5 * 1024 * 1024)}`], "grande.csv", { type: "text/csv" }));
    expect(await importarOrcamentoCsv(undefined, fd)).toEqual({ error: "Arquivo maior que 5 MB." });
  });
});

describe("F2: relatório com id que não existe", () => {
  it.each([
    ["razao", { conta: "naoexiste" }],
    ["projeto-detalhes", { projeto: "naoexiste" }],
  ])("%s: página de não encontrado, sem erro", async (slug, sp) => {
    const { default: Relatorio } = await import("@/app/(app)/relatorios/[slug]/page");
    await expect(Relatorio({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(sp) })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });
});

describe("F2: exportação do relatório com id que não existe", () => {
  it.each([
    ["razao", "conta"],
    ["projeto-detalhes", "projeto"],
  ])("%s: responde 404, sem erro", async (slug, param) => {
    const { GET } = await import("@/app/api/relatorios/[slug]/route");
    const r = await GET(new Request(`http://localhost/api/relatorios/${slug}?${param}=naoexiste`), { params: Promise.resolve({ slug }) });
    expect(r.status).toBe(404);
  });
});

describe("Revisão: envio para a caixa e de NF-e até 5 MB por envio", () => {
  const MB = 1024 * 1024;
  const pasta = mkdtempSync(path.join(tmpdir(), "prumo-revd-"));
  beforeAll(() => {
    process.env.STORAGE_DIR = pasta;
  });
  afterAll(() => {
    delete process.env.STORAGE_DIR;
    rmSync(pasta, { recursive: true, force: true });
  });
  const fd = (...tamanhos: number[]) => {
    const f = new FormData();
    tamanhos.forEach((t, i) => f.append("arquivos", new File([new Uint8Array(t)], `nota-${i}.xml`, { type: "text/xml" })));
    return f;
  };

  it("caixa de documentos: arquivos que somam mais de 5 MB são recusados", async () => {
    const { enviarDocumentos } = await import("@/app/acoes/documentos-recebidos");
    const antes = await prisma.attachment.count();
    expect(await enviarDocumentos(undefined, fd(3 * MB, 3 * MB))).toEqual({ error: "Arquivos somam mais de 5 MB." });
    expect(await prisma.attachment.count()).toBe(antes);
  });

  it("NF-e: XML que passa de 5 MB é recusado", async () => {
    const { enviarNFe } = await import("@/app/acoes/compras");
    expect(await enviarNFe(undefined, fd(5 * MB + 1))).toEqual({ error: "Arquivos somam mais de 5 MB." });
  });
});
