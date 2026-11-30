// Cifragem do Prisma (spec seguranca-dados): escrita cifra, leitura decifra (inclusive include),
// migração idempotente, documentHash acha o contato, ChaveErrada com outra chave, auditoria mascarada.
import { createCipheriv, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma, prismaBase } from "@/lib/db";
import { cifrado, decifrar, indiceCego, mascarar } from "@/lib/cofre";
import { migrarCifragem } from "@/lib/servicos/cifragem";

const ids: { contatos: string[]; docs: string[]; shares: string[]; webhooks: string[] } = { contatos: [], docs: [], shares: [], webhooks: [] };

afterAll(async () => {
  await prismaBase.webhook.deleteMany({ where: { id: { in: ids.webhooks } } });
  await prismaBase.documentShare.deleteMany({ where: { id: { in: ids.shares } } });
  await prismaBase.document.deleteMany({ where: { id: { in: ids.docs } } });
  await prismaBase.contact.deleteMany({ where: { id: { in: ids.contatos } } });
});

describe("cifragem do prisma", () => {
  it("escrita cifra, bruto tem v1: e a leitura estendida volta em claro", async () => {
    const c = await prisma.contact.create({
      data: { name: "Cofre Teste", isCustomer: true, document: "123.456.789-09", bankAgency: "1234", bankAccount: "5678-9", pixKey: "chave-pix@exemplo.com" },
    });
    ids.contatos.push(c.id);
    expect(c.document).toBe("123.456.789-09");
    const bruto = await prismaBase.contact.findUniqueOrThrow({ where: { id: c.id } });
    expect(bruto.document).toMatch(/^v1:/);
    expect(bruto.bankAgency).toMatch(/^v1:/);
    expect(bruto.pixKey).toMatch(/^v1:/);
    expect(cifrado(bruto.document)).toBe(true);
    const claro = await prisma.contact.findUniqueOrThrow({ where: { id: c.id } });
    expect(claro.document).toBe("123.456.789-09");
    expect(claro.bankAccount).toBe("5678-9");
    expect(claro.pixKey).toBe("chave-pix@exemplo.com");
    // o hash do índice cego acompanha a escrita
    expect(bruto.documentHash).toBe(indiceCego("12345678909"));
  });

  it("leitura decifra include aninhado (documento → contato)", async () => {
    const contato = await prisma.contact.create({ data: { name: "Cofre Include", document: "987.654.321-00" } });
    ids.contatos.push(contato.id);
    const doc = await prisma.document.create({
      data: { type: "INVOICE", status: "AUTHORISED", contactId: contato.id, number: "DOC-1", issueDate: new Date(), dueDate: new Date(), total: 10000 },
    });
    ids.docs.push(doc.id);
    const comInclude = await prisma.document.findUniqueOrThrow({ where: { id: doc.id }, include: { contact: true } });
    expect(comInclude.contact.document).toBe("987.654.321-00");
  });

  it("DocumentShare cifra o token e grava tokenHash", async () => {
    const contato = await prisma.contact.create({ data: { name: "Cofre Share" } });
    ids.contatos.push(contato.id);
    const doc = await prisma.document.create({
      data: { type: "INVOICE", status: "AUTHORISED", contactId: contato.id, number: "DOC-2", issueDate: new Date(), dueDate: new Date(), total: 20000 },
    });
    ids.docs.push(doc.id);
    const token = randomBytes(32).toString("base64url");
    const share = await prisma.documentShare.create({ data: { documentId: doc.id, token } });
    ids.shares.push(share.id);
    const bruto = await prismaBase.documentShare.findUniqueOrThrow({ where: { id: share.id } });
    expect(bruto.token).toMatch(/^v1:/);
    expect(bruto.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const claro = await prisma.documentShare.findUniqueOrThrow({ where: { id: share.id } });
    expect(claro.token).toBe(token);
  });

  it("migrarCifragem cifra dado antigo e é idempotente", async () => {
    const { hashToken } = await import("@/lib/tokens");
    const contato = await prismaBase.contact.create({ data: { name: "Cofre Antigo", document: "111.222.333-44" } });
    ids.contatos.push(contato.id);
    const doc = await prismaBase.document.create({
      data: { type: "INVOICE", status: "AUTHORISED", contactId: contato.id, number: "DOC-3", issueDate: new Date(), dueDate: new Date(), total: 30000 },
    });
    ids.docs.push(doc.id);
    const token = randomBytes(32).toString("base64url");
    const share = await prismaBase.documentShare.create({ data: { documentId: doc.id, token } });
    ids.shares.push(share.id);
    const brutoAntes = await prismaBase.contact.findUniqueOrThrow({ where: { id: contato.id } });
    expect(brutoAntes.document).toBe("111.222.333-44");

    const r1 = await migrarCifragem();
    expect(r1.campos).toBeGreaterThanOrEqual(2); // document do contato + token do share
    const bruto = await prismaBase.contact.findUniqueOrThrow({ where: { id: contato.id } });
    expect(bruto.document).toMatch(/^v1:/);
    expect(bruto.documentHash).toBe(indiceCego("11122233344"));
    const shareBruto = await prismaBase.documentShare.findUniqueOrThrow({ where: { id: share.id } });
    expect(shareBruto.tokenHash).toBe(hashToken(token));
    const claro = await prisma.contact.findUniqueOrThrow({ where: { id: contato.id } });
    expect(claro.document).toBe("111.222.333-44");

    // 2ª vez: nada muda
    const r2 = await migrarCifragem();
    const bruto2 = await prismaBase.contact.findUniqueOrThrow({ where: { id: contato.id } });
    expect(bruto2.document).toBe(bruto.document);
    expect(r2.campos).toBe(0);
    expect(r2.auditoria).toBe(0);
  });

  it("documentHash acha o contato", async () => {
    const achado = await prisma.contact.findFirst({ where: { documentHash: indiceCego("12345678909") } });
    expect(achado).not.toBeNull();
    const ninguem = await prisma.contact.findFirst({ where: { documentHash: indiceCego("00000000000") } });
    expect(ninguem).toBeNull();
  });

  it("decifrar com outra chave: ChaveErrada", async () => {
    const bruto = await prismaBase.contact.findFirstOrThrow({ where: { document: { startsWith: "v1:" } } });
    expect(() => decifrar(bruto.document)).not.toThrow(); // abre com a chave de teste
    // mesmo formato, cifrado com 32 bytes diferentes
    const outra = randomBytes(32);
    const original = Buffer.from((bruto.document as string).slice(3), "base64url");
    const iv = original.subarray(0, 12);
    const e = createCipheriv("aes-256-gcm", outra, iv);
    const dados = Buffer.concat([e.update("outro", "utf8"), e.final()]);
    const deOutraChave = "v1:" + Buffer.concat([iv, e.getAuthTag(), dados]).toString("base64url");
    expect(() => decifrar(deOutraChave)).toThrow(/A chave dos dados não abre/);
  });

  it("auditoria de contato grava o CPF mascarado", async () => {
    const contato = await prisma.contact.create({ data: { name: "Cofre Auditoria", document: "555.666.777-88" } });
    ids.contatos.push(contato.id);
    const { registrar } = await import("@/lib/auditoria");
    await prisma.$transaction(async (tx) => {
      await registrar(tx, { entity: "Contact", entityId: contato.id, action: "CREATE", after: { name: "Cofre Auditoria", document: "555.666.777-88" }, summary: "Teste" });
    });
    const log = await prismaBase.auditLog.findFirstOrThrow({ where: { entity: "Contact", entityId: contato.id }, orderBy: { at: "desc" } });
    const after = JSON.parse(log.after as string) as Record<string, unknown>;
    expect(after.document).toBe(mascarar("555.666.777-88"));
    expect(String(after.document)).toMatch(/^••••/);
    expect(String(after.document)).not.toContain("555.666");
  });
});
