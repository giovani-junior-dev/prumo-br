// Critério A2 e permissões das ações da cobrança online pelo Asaas (cobranca-asaas).
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, prismaBase } from "@/lib/db";
import { lerConfigCobranca } from "@/lib/cobranca-online/servico";
import {
  cancelarCobrancaAsaas,
  gerarCobrancaAsaas,
  novoTokenWebhook,
  salvarAsaas,
  testarAsaas,
} from "@/app/acoes/cobranca-online";
import { comoUsuario, form } from "./sessao";

const fetchOriginal = globalThis.fetch;

afterAll(async () => {
  await prisma.$disconnect();
  await prismaBase.$disconnect();
});

beforeEach(async () => {
  await prisma.configCobranca.deleteMany();
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  vi.restoreAllMocks();
});

async function contasTeste() {
  const banco = await prisma.bankAccount.findFirstOrThrow();
  const despesa = await prisma.account.findFirstOrThrow({
    where: { type: { in: ["EXPENSE", "DIRECT_COST"] }, archived: false },
  });
  return { banco, despesa };
}

describe("cobranca-online ações (A2)", () => {
  it("só ADMIN configura, testa conexão e gera token do webhook", async () => {
    const { banco, despesa } = await contasTeste();
    for (const papel of ["FINANCEIRO", "LEITURA"] as const) {
      await comoUsuario(papel);
      const r1 = await salvarAsaas(
        undefined,
        form({
          ativo: "on",
          ambiente: "SANDBOX",
          chave: "chave-asaas",
          bankAccountId: banco.id,
          tarifaAccountId: despesa.id,
        }),
      );
      expect(r1?.error).toMatch(/administradores/);
      expect((await testarAsaas(undefined, form({})))?.error).toMatch(/administradores/);
      const r3 = await novoTokenWebhook(undefined, form({}));
      expect(r3 && "error" in r3 ? r3.error : undefined).toMatch(/administradores/);
    }
  });

  it("valida campos obrigatórios ao ativar", async () => {
    const { banco, despesa } = await contasTeste();
    await comoUsuario("ADMIN");

    expect(
      (
        await salvarAsaas(
          undefined,
          form({ ativo: "on", ambiente: "SANDBOX", chave: "", bankAccountId: banco.id, tarifaAccountId: despesa.id }),
        )
      )?.error,
    ).toBe("Informe a chave da API do Asaas.");

    expect(
      (
        await salvarAsaas(
          undefined,
          form({ ativo: "on", ambiente: "SANDBOX", chave: "asaas_123", bankAccountId: "", tarifaAccountId: despesa.id }),
        )
      )?.error,
    ).toBe("Escolha a conta bancária que recebe pelo Asaas.");

    expect(
      (
        await salvarAsaas(
          undefined,
          form({ ativo: "on", ambiente: "SANDBOX", chave: "asaas_123", bankAccountId: banco.id, tarifaAccountId: "" }),
        )
      )?.error,
    ).toBe("Escolha a conta de despesa da tarifa.");
  });

  it("salva chave cifrada v1:, mantém em branco, testa conexão e gera token com hash (A2)", async () => {
    const { banco, despesa } = await contasTeste();
    await comoUsuario("ADMIN");

    const salvo = await salvarAsaas(
      undefined,
      form({
        ativo: "on",
        ambiente: "SANDBOX",
        chave: "asaas_sandbox_segredo",
        automatico: "on",
        bankAccountId: banco.id,
        tarifaAccountId: despesa.id,
      }),
    );
    expect(salvo?.error).toBeUndefined();
    expect(salvo?.ok).toBe("Configuração do Asaas salva.");

    const crua = await prismaBase.configCobranca.findUniqueOrThrow({ where: { id: "unica" } });
    expect(crua.chave.startsWith("v1:")).toBe(true);
    expect(crua.chave).not.toContain("asaas_sandbox_segredo");

    const telaAntes = await lerConfigCobranca();
    expect(telaAntes).toEqual({
      ativo: true,
      ambiente: "SANDBOX",
      chaveSalva: true,
      webhookConfigurado: false,
      automatico: true,
      bankAccountId: banco.id,
      tarifaAccountId: despesa.id,
    });

    // Salvar sem chave mantém a chave salva
    const resalvo = await salvarAsaas(
      undefined,
      form({
        ativo: "on",
        ambiente: "SANDBOX",
        chave: "",
        bankAccountId: banco.id,
        tarifaAccountId: despesa.id,
      }),
    );
    expect(resalvo?.ok).toBe("Configuração do Asaas salva.");
    const cruaDepois = await prismaBase.configCobranca.findUniqueOrThrow({ where: { id: "unica" } });
    expect(cruaDepois.chave).toBe(crua.chave);

    // Testar conexão
    globalThis.fetch = vi.fn(async (url, init) => {
      expect(String(url)).toContain("/myAccount");
      expect((init?.headers as Record<string, string>)?.access_token).toBe("asaas_sandbox_segredo");
      return new Response(JSON.stringify({ name: "Aurora Ltda" }), { status: 200 });
    }) as typeof fetch;

    const testeOk = await testarAsaas(undefined, form({}));
    expect(testeOk).toEqual({ ok: "Conexão com o Asaas ok: Aurora Ltda." });

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ errors: [{ description: "Chave inválida" }] }), { status: 401 });
    }) as typeof fetch;
    const testeErro = await testarAsaas(undefined, form({}));
    expect(testeErro?.error).toContain("401");

    // Gerar token do webhook: devolve uma vez e guarda só o sha256
    const tok = await novoTokenWebhook(undefined, form({}));
    expect(tok?.ok).toBe("Token gerado. Copie agora: ele não aparece de novo.");
    const tokenClaro = (tok as { token?: string })?.token ?? "";
    expect(tokenClaro.length).toBeGreaterThan(20);

    const aposToken = await prisma.configCobranca.findUniqueOrThrow({ where: { id: "unica" } });
    expect(aposToken.webhookTokenHash).not.toBe(tokenClaro);
    expect(aposToken.webhookTokenHash).toBe(createHash("sha256").update(tokenClaro).digest("hex"));

    const telaDepois = await lerConfigCobranca();
    expect(telaDepois.webhookConfigurado).toBe(true);
  });

  it("LEITURA não gera nem cancela cobrança na fatura", async () => {
    await comoUsuario("LEITURA");
    expect((await gerarCobrancaAsaas(undefined, form({ id: "doc-1" })))?.error).toMatch(/somente leitura/);
    expect((await cancelarCobrancaAsaas(undefined, form({ id: "doc-1" })))?.error).toMatch(/somente leitura/);
  });
});
