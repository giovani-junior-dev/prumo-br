// Spec 08, fase 3: caixa de documentos (arquivos que ainda não viraram lançamento).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import {
  anexarARegistro,
  arquivarDocumento,
  contarCaixa,
  criarDespesaDoArquivo,
  criarDocumentoDoArquivo,
  criarPasta,
  enviarParaCaixa,
  excluirDocumentoRecebido,
  excluirPasta,
  listarCaixa,
  moverParaPasta,
  renomearPasta,
  restaurarDocumento,
} from "@/lib/servicos/documentos-recebidos";
import { comoUsuario } from "./sessao";

const pasta = mkdtempSync(path.join(tmpdir(), "prumo-caixa-"));
beforeAll(async () => {
  process.env.STORAGE_DIR = pasta;
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  delete process.env.STORAGE_DIR;
  rmSync(pasta, { recursive: true, force: true });
  await prisma.$disconnect();
});

const PDF = new TextEncoder().encode("%PDF-1.4\n% documento recebido\n");
const enviar = async (nome = "boleto.pdf") => (await enviarParaCaixa([{ nome, bytes: PDF }]))[0];

describe("caixa de documentos [C13, X19]", () => {
  it("enviar põe vários arquivos na caixa de entrada", async () => {
    const r = await enviarParaCaixa([
      { nome: "a.pdf", bytes: PDF },
      { nome: "b.pdf", bytes: PDF, descricao: "De: fornecedor@x.com · Assunto: Boleto" },
    ]);
    expect(r).toHaveLength(2);
    expect(r[1]).toMatchObject({ status: "INBOX", folder: "", ownerType: "Inbox", ownerId: null, description: "De: fornecedor@x.com · Assunto: Boleto" });
    expect((await listarCaixa({ aba: "entrada" })).map((a) => a.id)).toEqual(expect.arrayContaining(r.map((a) => a.id)));
  });

  it("criar conta a pagar a partir do arquivo move o anexo para a conta", async () => {
    const a = await enviar("conta-luz.pdf");
    const fornecedor = await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } });
    const docId = await criarDocumentoDoArquivo(a.id, "BILL", fornecedor.id);
    const doc = await prisma.document.findUniqueOrThrow({ where: { id: docId } });
    expect(doc).toMatchObject({ type: "BILL", status: "DRAFT", contactId: fornecedor.id });
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ ownerType: "Document", ownerId: docId, status: "ATTACHED", folder: "" });
    expect((await listarCaixa({ aba: "entrada" })).map((x) => x.id)).not.toContain(a.id);
    await expect(criarDocumentoDoArquivo(a.id, "BILL", fornecedor.id)).rejects.toThrow("Este arquivo não está mais na caixa de documentos.");
  });

  it("criar despesa a partir do arquivo grava a despesa com o anexo", async () => {
    const a = await enviar("recibo-taxi.pdf");
    const conta = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE", systemKey: null } });
    const id = await criarDespesaDoArquivo(a.id, { payee: "Táxi", description: "", date: today(), amount: 4_500, accountId: conta.id });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id } })).toMatchObject({ payee: "Táxi", amount: 4_500, status: "DRAFT" });
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ ownerType: "ExpenseClaim", ownerId: id, status: "ATTACHED" });
  });

  it("anexar a registro existente", async () => {
    const a = await enviar();
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    await anexarARegistro(a.id, "Contact", cliente.id);
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ ownerType: "Contact", ownerId: cliente.id, status: "ATTACHED" });
    await expect(anexarARegistro((await enviar()).id, "Contact", "nao-existe")).rejects.toThrow("Registro não encontrado.");
  });

  it("arquivar e mover entre pastas; excluir a pasta devolve os arquivos à caixa de entrada", async () => {
    const a = await enviar();
    const p = await criarPasta("Notas fiscais");
    await expect(criarPasta("notas fiscais")).rejects.toThrow("Já existe uma pasta com esse nome.");
    await moverParaPasta(a.id, p.id);
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "INBOX", folder: "Notas fiscais" });
    expect((await listarCaixa({ aba: "pastas", pasta: "Notas fiscais" })).map((x) => x.id)).toEqual([a.id]);
    expect((await listarCaixa({ aba: "entrada" })).map((x) => x.id)).not.toContain(a.id);

    await renomearPasta(p.id, "NF-e");
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).folder).toBe("NF-e");
    await excluirPasta(p.id);
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "INBOX", folder: "" });

    await arquivarDocumento(a.id);
    expect((await listarCaixa({ aba: "arquivados" })).map((x) => x.id)).toContain(a.id);
    expect((await contarCaixa()).arquivados).toBeGreaterThan(0);
    await restaurarDocumento(a.id);
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "INBOX", folder: "" });

    await excluirDocumentoRecebido(a.id);
    expect(await prisma.attachment.count({ where: { id: a.id } })).toBe(0);
  });

  it("não mexe em anexo que já pertence a um registro", async () => {
    const a = await enviar();
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    await anexarARegistro(a.id, "Contact", cliente.id);
    await expect(arquivarDocumento(a.id)).rejects.toThrow("Este arquivo não está mais na caixa de documentos.");
    await expect(excluirDocumentoRecebido(a.id)).rejects.toThrow("Este arquivo não está mais na caixa de documentos.");
  });
});
