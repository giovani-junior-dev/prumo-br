// Unitário do link seguro (spec seguranca-acesso): marcador, emissão na hora do envio, ocultar e limpar.
// O Prisma é substituído por um mapa em memória; o módulo não pode importar @/lib/servicos/usuarios.
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://app.teste";

const estado = vi.hoisted(() => ({
  tokens: new Map<string, Record<string, unknown>>(),
  mensagens: new Map<string, Record<string, unknown>>(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    userToken: {
      findUnique: async ({ where: { id } }: { where: { id: string } }) => estado.tokens.get(id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = `tok-${estado.tokens.size + 1}`;
        const row = { id, usedAt: null, ...data };
        estado.tokens.set(id, row);
        return row;
      },
    },
    emailMessage: {
      findMany: async ({ where }: { where: { status: string; relatedType: string } }) =>
        [...estado.mensagens.values()].filter((m) => m.status === where.status && m.relatedType === where.relatedType),
      update: async ({ where: { id }, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const m = estado.mensagens.get(id);
        if (!m) throw new Error("mensagem inexistente");
        Object.assign(m, data);
        return m;
      },
    },
  },
}));

import { hashToken } from "@/lib/tokens";
import { MARCADOR_LINK, emitirLinkSeguro, limparLinksAntigos, ocultarLink } from "@/lib/email/link-seguro";

const tokenOk: { id: string; kind: string; email: string; name: string; role: string; userId: string | null; projectId: string | null; tokenHash: string; expiresAt: Date; usedAt: Date | null } = {
  id: "t1",
  kind: "INVITE",
  email: "nova@exemplo.com",
  name: "Nova Pesso",
  role: "LEITURA",
  userId: null,
  projectId: null,
  tokenHash: "a".repeat(64),
  expiresAt: new Date(Date.now() + 3_600_000),
  usedAt: null,
};

const token = (extra: Partial<typeof tokenOk>) => ({ ...tokenOk, ...extra });

beforeEach(() => {
  estado.tokens.clear();
  estado.mensagens.clear();
  estado.tokens.set("t1", token({}));
});

describe("ocultarLink", () => {
  it("troca o marcador e as URLs de convite/senha (com ou sem o endereço) por (link oculto)", () => {
    const url = "https://app.teste/convite/AbC-_1234567890123456789012345678901234567890";
    expect(ocultarLink(`Use ${MARCADOR_LINK} para entrar.`)).toBe("Use (link oculto) para entrar.");
    expect(ocultarLink(`Acesse ${url} agora.`)).toBe("Acesse (link oculto) agora.");
    expect(ocultarLink('Clique <a href="https://app.teste/senha/Xy-_1234567890123456789012345678901234567890">aqui</a>')).toBe('Clique <a href="(link oculto)">aqui</a>');
    expect(ocultarLink("/senha/AbC-_1234567890123456789012345678901234567890")).toBe("(link oculto)");
  });

  it("não mexe em texto sem link de convite ou redefinição", () => {
    expect(ocultarLink("Veja https://app.teste/fatura/FAT-1 e /convite (sem token).")).toBe("Veja https://app.teste/fatura/FAT-1 e /convite (sem token).");
  });
});

describe("emitirLinkSeguro", () => {
  it("recusa token inexistente, usado ou vencido, com a mensagem do contrato", async () => {
    await expect(emitirLinkSeguro("t2")).rejects.toThrow("O link deste e-mail venceu ou já foi usado. Gere um novo convite ou peça nova redefinição.");
    estado.tokens.set("t1", token({ usedAt: new Date() }));
    await expect(emitirLinkSeguro("t1")).rejects.toThrow("venceu ou já foi usado");
    estado.tokens.set("t1", token({ expiresAt: new Date(Date.now() - 1000) }));
    await expect(emitirLinkSeguro("t1")).rejects.toThrow("venceu ou já foi usado");
  });

  it("emite um token NOVO com os mesmos dados e devolve o link real", async () => {
    estado.tokens.set("t1", token({ projectId: "p1", userId: "u1" }));
    const link = await emitirLinkSeguro("t1");
    expect(link).toMatch(/^https:\/\/app\.teste\/convite\/[A-Za-z0-9_-]{43}$/);
    const tokenEmitido = link.split("/").pop()!;
    const novo = [...estado.tokens.values()].find((t) => t.id !== "t1")!;
    expect(novo).toMatchObject({ kind: "INVITE", email: "nova@exemplo.com", name: "Nova Pesso", role: "LEITURA", userId: "u1", projectId: "p1", usedAt: null });
    expect(novo.tokenHash).toBe(hashToken(tokenEmitido));
    expect(novo.expiresAt).toBe(tokenOk.expiresAt);
  });

  it("RESET devolve o link de /senha/", async () => {
    estado.tokens.set("t1", token({ kind: "RESET", userId: "u1" }));
    expect(await emitirLinkSeguro("t1")).toMatch(/^https:\/\/app\.teste\/senha\/[A-Za-z0-9_-]{43}$/);
  });
});

describe("limparLinksAntigos", () => {
  it("limpa html e text das mensagens SENT de UserToken e devolve quantas mudaram", async () => {
    estado.mensagens.set("m1", { id: "m1", status: "SENT", relatedType: "UserToken", html: `<p>Entre em https://app.teste/convite/AbC-_1234567890123456789012345678901234567890</p>`, text: "Entre em https://app.teste/convite/AbC-_1234567890123456789012345678901234567890" });
    estado.mensagens.set("m2", { id: "m2", status: "SENT", relatedType: "UserToken", html: "<p>Sem link.</p>", text: "Sem link." });
    estado.mensagens.set("m3", { id: "m3", status: "QUEUED", relatedType: "UserToken", html: "https://app.teste/senha/Z-_12345678901234567890123456789012345678901", text: "" });
    estado.mensagens.set("m4", { id: "m4", status: "SENT", relatedType: "Document", html: "https://app.teste/senha/Z-_12345678901234567890123456789012345678901", text: "" });
    expect(await limparLinksAntigos()).toBe(1);
    expect(estado.mensagens.get("m1")!.html).toBe("<p>Entre em (link oculto)</p>");
    expect(estado.mensagens.get("m1")!.text).toBe("Entre em (link oculto)");
    expect(estado.mensagens.get("m3")!.html).toContain("/senha/Z-_");
    expect(estado.mensagens.get("m4")!.html).toContain("/senha/Z-_");
    expect(await limparLinksAntigos()).toBe(0);
  });
});
