// Critério A2 e permissões das ações da emissão de NFS-e.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, prismaBase } from "@/lib/db";
import { lerConfigNota } from "@/lib/nota/servico";
import {
  atualizarNfse,
  cancelarNfse,
  emitirNfse,
  salvarNota,
  testarNotaAcao,
} from "@/app/acoes/nota";
import { comoUsuario, form } from "./sessao";

const fetchOriginal = globalThis.fetch;

afterAll(async () => {
  await prisma.configNota.deleteMany();
  await prisma.$disconnect();
  await prismaBase.$disconnect();
});

beforeEach(async () => {
  await prisma.configNota.deleteMany();
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  vi.restoreAllMocks();
});

describe("nota-acoes (A2)", () => {
  it("só ADMIN configura e testa conexão de NFS-e", async () => {
    for (const papel of ["FINANCEIRO", "LEITURA"] as const) {
      await comoUsuario(papel);
      const r1 = await salvarNota(
        undefined,
        form({
          provedor: "FOCUS",
          ambiente: "HOMOLOGACAO",
          chave: "token-focus",
          codigoTributacaoNacional: "010701",
        }),
      );
      expect(r1?.error).toMatch(/administradores/);
      expect((await testarNotaAcao(undefined, form({})))?.error).toMatch(/administradores/);
    }
  });

  it("valida campos obrigatórios ao salvar configuração de NFS-e", async () => {
    await comoUsuario("ADMIN");

    expect(
      (
        await salvarNota(
          undefined,
          form({
            provedor: "INVALIDO",
            ambiente: "HOMOLOGACAO",
          }),
        )
      )?.error,
    ).toBe("Escolha o provedor.");

    expect(
      (
        await salvarNota(
          undefined,
          form({
            provedor: "FOCUS",
            ambiente: "HOMOLOGACAO",
            chave: "",
            codigoTributacaoNacional: "010701",
          }),
        )
      )?.error,
    ).toBe("Informe o token da Focus NFe.");

    expect(
      (
        await salvarNota(
          undefined,
          form({
            provedor: "FOCUS",
            ambiente: "HOMOLOGACAO",
            chave: "token-focus",
            codigoTributacaoNacional: "123",
          }),
        )
      )?.error,
    ).toBe("Informe o código de tributação nacional (6 dígitos).");

    expect(
      (
        await salvarNota(
          undefined,
          form({
            provedor: "ASAAS",
            ambiente: "HOMOLOGACAO",
            codigoTributacaoNacional: "010701",
          }),
        )
      )?.error,
    ).toBe("Configure primeiro a conta Asaas em Pagamentos online.");
  });

  it("salva token da Focus cifrado v1:, mantém em branco e testa conexão (A2)", async () => {
    await comoUsuario("ADMIN");

    const salvo = await salvarNota(
      undefined,
      form({
        provedor: "FOCUS",
        ambiente: "HOMOLOGACAO",
        chave: "focus_homolog_segredo",
        inscricaoMunicipal: "12345",
        serie: "1",
        proximoNumero: "10",
        codigoServicoMunicipal: "107",
        itemListaServico: "01.07",
        codigoTributacaoNacional: "010701",
        aliquotaIss: "2,5",
      }),
    );
    expect(salvo?.error).toBeUndefined();
    expect(salvo?.ok).toBe("Configuração de NFS-e salva.");

    const crua = await prismaBase.configNota.findUniqueOrThrow({ where: { id: "unica" } });
    expect(crua.chave.startsWith("v1:")).toBe(true);
    expect(crua.chave).not.toContain("focus_homolog_segredo");

    const tela = await lerConfigNota();
    expect(tela).toEqual({
      provedor: "FOCUS",
      ambiente: "HOMOLOGACAO",
      chaveSalva: true,
      inscricaoMunicipal: "12345",
      serie: "1",
      proximoNumero: 10,
      codigoServicoMunicipal: "107",
      itemListaServico: "01.07",
      codigoTributacaoNacional: "010701",
      aliquotaIss: 2.5,
    });
    expect(JSON.stringify(tela)).not.toContain("focus_homolog_segredo");

    // Salvar sem token mantém o token salvo
    const resalvo = await salvarNota(
      undefined,
      form({
        provedor: "FOCUS",
        ambiente: "HOMOLOGACAO",
        chave: "",
        inscricaoMunicipal: "12345",
        codigoTributacaoNacional: "010701",
      }),
    );
    expect(resalvo?.ok).toBe("Configuração de NFS-e salva.");
    const cruaDepois = await prismaBase.configNota.findUniqueOrThrow({ where: { id: "unica" } });
    expect(cruaDepois.chave).toBe(crua.chave);

    // Testar conexão (Focus trata 404 em referência inexistente como autenticado)
    globalThis.fetch = vi.fn(async (url, init) => {
      expect(String(url)).toContain("/v2/nfsen/");
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? "";
      expect(auth).toBe(`Basic ${Buffer.from("focus_homolog_segredo:").toString("base64")}`);
      return new Response(JSON.stringify({ codigo: "nao_encontrado" }), { status: 404 });
    }) as typeof fetch;

    const testeOk = await testarNotaAcao(undefined, form({}));
    expect(testeOk?.error).toBeUndefined();
    expect(testeOk?.ok).toMatch(/^Conexão com o provedor ok:/);

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ erros: [{ mensagem: "Token inválido" }] }), { status: 401 });
    }) as typeof fetch;
    const testeErro = await testarNotaAcao(undefined, form({}));
    expect(testeErro?.error).toBeTruthy();
  });

  it("LEITURA não emite, atualiza nem cancela NFS-e na fatura", async () => {
    await comoUsuario("LEITURA");
    expect((await emitirNfse(undefined, form({ id: "doc-1" })))?.error).toMatch(/somente leitura/);
    expect((await atualizarNfse(undefined, form({ id: "doc-1" })))?.error).toMatch(/somente leitura/);
    expect((await cancelarNfse(undefined, form({ id: "doc-1", motivo: "Motivo de cancelamento válido" })))?.error).toMatch(/somente leitura/);
  });
});
