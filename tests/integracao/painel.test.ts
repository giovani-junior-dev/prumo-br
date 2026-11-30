// Spec 12: painel configurável, preferência por usuário em UserPreference.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { painelDoUsuario, restaurarPainel, orcamentoDoPainel, CHAVE_PAINEL } from "@/lib/servicos/painel";
import { today } from "@/lib/contabil/datas";
import { editarPainel, restaurarPainelPadrao } from "@/app/acoes/painel";
import { comoUsuario, form } from "./sessao";

afterAll(() => prisma.$disconnect());

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const pref = (userId: string) => prisma.userPreference.findUnique({ where: { userId_key: { userId, key: CHAVE_PAINEL } } });

describe("I10/X24: painel padrão", () => {
  it("um cartão por conta bancária ativa, depois os demais; os novos escondidos", async () => {
    const adm = await comoUsuario("ADMIN");
    const bancos = await prisma.bankAccount.findMany({ where: { account: { archived: false } }, include: { account: true }, orderBy: { account: { code: "asc" } } });
    const p = await painelDoUsuario(adm!.id);
    expect(bancos.length).toBeGreaterThan(0);
    expect(p.itens.slice(0, bancos.length)).toEqual(bancos.map((b) => ({ id: `banco:${b.id}`, titulo: b.account.name, visivel: true })));
    expect(p.itens.filter((i) => !i.visivel).map((i) => i.id)).toEqual(["fluxo-30", "indicadores", "orcamento", "faturaveis"]);
  });
});

describe("I10/X24: ordem e visibilidade gravadas por usuário", () => {
  it("cada usuário guarda o próprio painel; o dos outros continua no padrão", async () => {
    const fin = await comoUsuario("FINANCEIRO");
    const padrao = await painelDoUsuario(fin!.id);
    expect(await editarPainel(undefined, form({ op: "descer", id: "faturas" }))).toEqual({ ok: "Painel atualizado." });
    expect(await editarPainel(undefined, form({ op: "esconder", id: "lucro" }))).toEqual({ ok: "Painel atualizado." });
    expect(await editarPainel(undefined, form({ op: "mostrar", id: "fluxo-30" }))).toEqual({ ok: "Painel atualizado." });

    const p = await painelDoUsuario(fin!.id);
    const i = ids(padrao.itens).indexOf("faturas");
    expect(ids(p.itens)[i + 1]).toBe("faturas");
    expect(p.itens.find((x) => x.id === "lucro")?.visivel).toBe(false);
    expect(p.itens.find((x) => x.id === "fluxo-30")?.visivel).toBe(true);
    const salvo = JSON.parse((await pref(fin!.id))!.value);
    expect(salvo).toEqual(p.itens.map(({ id, visivel }) => ({ id, visivel })));

    const adm = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    expect(await pref(adm.id)).toBeNull();
    expect((await painelDoUsuario(adm.id)).itens.find((x) => x.id === "lucro")?.visivel).toBe(true);
  });

  it("leitura também monta o próprio painel", async () => {
    const lei = await comoUsuario("LEITURA");
    expect(await editarPainel(undefined, form({ op: "esconder", id: "tarefas" }))).toEqual({ ok: "Painel atualizado." });
    expect((await painelDoUsuario(lei!.id)).itens.find((x) => x.id === "tarefas")?.visivel).toBe(false);
  });

  it("operação ou cartão inválido não grava nada", async () => {
    const adm = await comoUsuario("ADMIN");
    expect(await editarPainel(undefined, form({ op: "apagar", id: "lucro" }))).toEqual({ error: "Operação inválida." });
    expect(await editarPainel(undefined, form({ op: "esconder", id: "xyz" }))).toEqual({ error: "Cartão não encontrado." });
    expect(await pref(adm!.id)).toBeNull();
  });

  it("Restaurar padrão apaga a preferência e volta à ordem padrão", async () => {
    const fin = await comoUsuario("FINANCEIRO");
    expect(await pref(fin!.id)).not.toBeNull();
    expect(await restaurarPainelPadrao(undefined, form({}))).toEqual({ ok: "Painel restaurado." });
    expect(await pref(fin!.id)).toBeNull();
    const adm = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    expect((await painelDoUsuario(fin!.id)).itens).toEqual((await painelDoUsuario(adm.id)).itens);
  });

  it("conta bancária criada depois entra no fim do painel salvo, visível; arquivada sai", async () => {
    const lei = await comoUsuario("LEITURA");
    const antes = await painelDoUsuario(lei!.id);
    const conta = await prisma.account.create({ data: { code: "1.1.98", name: "Banco do teste do painel", type: "BANK", bankAccount: { create: { bankName: "Teste", agency: "1", number: "2" } } }, include: { bankAccount: true } });
    try {
      const depois = await painelDoUsuario(lei!.id);
      expect(ids(depois.itens)).toEqual([...ids(antes.itens), `banco:${conta.bankAccount!.id}`]);
      expect(depois.itens.at(-1)).toEqual({ id: `banco:${conta.bankAccount!.id}`, titulo: "Banco do teste do painel", visivel: true });
      await prisma.account.update({ where: { id: conta.id }, data: { archived: true } });
      expect(ids((await painelDoUsuario(lei!.id)).itens)).toEqual(ids(antes.itens));
    } finally {
      await prisma.bankAccount.delete({ where: { accountId: conta.id } });
      await prisma.account.delete({ where: { id: conta.id } });
      await restaurarPainel(lei!.id);
    }
  });
});

describe("Revisão S5: cartão Orçamento × realizado mostra o ano do orçamento", () => {
  it("orçamento de outro ano soma o ano inteiro; do ano atual, até o mês de hoje", async () => {
    const hoje = today();
    const ano = hoje.getUTCFullYear();
    const mes = hoje.getUTCMonth() + 1;
    const receita = await prisma.account.findFirstOrThrow({ where: { type: "REVENUE", archived: false } });
    const linhas = Array.from({ length: 12 }, (_, m) => ({ accountId: receita.id, month: m + 1, amount: 1000 }));
    const futuro = await prisma.budget.create({ data: { name: "Orçamento futuro do painel", year: ano + 5, status: "ACTIVE", lines: { create: linhas } } });
    try {
      const f = await orcamentoDoPainel(hoje);
      expect(f).toMatchObject({ nome: "Orçamento futuro do painel", ano: ano + 5, rotulo: `jan a dez/${ano + 5} · ano inteiro` });
      expect(f!.linhas.find((l) => l.secao === "Receitas")).toEqual({ secao: "Receitas", orcado: 12000, realizado: 0 });
    } finally {
      await prisma.budget.delete({ where: { id: futuro.id } });
    }
    const atual = await prisma.budget.create({ data: { name: "Orçamento atual do painel", year: ano, status: "ACTIVE", lines: { create: linhas } } });
    try {
      const a = await orcamentoDoPainel(hoje);
      expect(a).toMatchObject({ nome: "Orçamento atual do painel", ano, rotulo: expect.stringContaining(`/${ano} · até hoje`) });
      expect(a!.linhas.find((l) => l.secao === "Receitas")?.orcado).toBe(1000 * mes);
    } finally {
      await prisma.budget.delete({ where: { id: atual.id } });
    }
  });
});
