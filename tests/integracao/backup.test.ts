// Spec seguranca-dados (dev-3): backup → banco alterado → restauração devolve as linhas e os anexos.
// Roda contra SQLite (prisma/test.db); BACKUP_DIR e STORAGE_DIR em pastas temporárias do teste.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, prismaBase } from "@/lib/db";
import { gerarBackup, restaurarBackup, ultimoBackup } from "@/lib/backup";

const CPF = "529.982.247-25";
const CONTEUDO_ANEXO = "conteudo do anexo de teste";
// Attachment.path tem de casar com RE_CAMINHO_ANEXO (aaaa/mm/<32 hex>), senão a restauração recusa.
const REL_ANEXO = "2026/11/" + "a".repeat(32);
let pasta: string;

beforeAll(() => {
  pasta = mkdtempSync(path.join(tmpdir(), "prumo-backup-teste-"));
  process.env.BACKUP_DIR = path.join(pasta, "backups");
  process.env.STORAGE_DIR = path.join(pasta, "anexos");
  mkdirSync(process.env.BACKUP_DIR);
  mkdirSync(process.env.STORAGE_DIR, { recursive: true });
  mkdirSync(path.join(process.env.STORAGE_DIR, "2026", "11"), { recursive: true });
  writeFileSync(path.join(process.env.STORAGE_DIR, "2026", "11", REL_ANEXO.split("/").pop()!), CONTEUDO_ANEXO);
});

afterAll(async () => {
  // limpeza: a restauração trouxe de volta a fixture; sem ela, contatos.test.ts vê
  // o CPF 529.982.247-25 como já existente ("Atualiza" em vez de "Novo").
  await prismaBase.attachment.deleteMany({ where: { path: REL_ANEXO } });
  await prisma.contact.deleteMany({ where: { name: { in: ["Cifrado Backup", "Alterado"] } } });
  rmSync(pasta, { recursive: true, force: true });
  return prisma.$disconnect();
});

describe("backup e restauração", () => {
  it("gera o arquivo cifrado com o formato esperado", async () => {
    const contato = await prisma.contact.create({ data: { name: "Cifrado Backup", document: CPF } });
    await prisma.attachment.create({
      data: {
        ownerType: "Contact",
        ownerId: contato.id,
        fileName: "doc.pdf",
        mime: "application/pdf",
        size: CONTEUDO_ANEXO.length,
        sha256: "a".repeat(64),
        path: REL_ANEXO,
        uploadedBy: "tester",
      },
    });

    const r = await gerarBackup();
    expect(existsSync(r.arquivo)).toBe(true);
    expect(path.basename(r.arquivo)).toMatch(/^prumo-backup-\d{8}-\d{6}\.prumo$/);
    const bruto = readFileSync(r.arquivo);
    expect(bruto.subarray(0, 8).toString("utf8")).toBe("PRUMOBK1");
    expect(r.bytes).toBe(bruto.length);

    // altera e apaga: a restauração tem de trazer de volta
    await prisma.contact.update({ where: { id: contato.id }, data: { name: "Alterado" } });
    await prisma.attachment.delete({ where: { id: (await prisma.attachment.findFirstOrThrow({ where: { path: REL_ANEXO } })).id } });
    await prisma.contact.delete({ where: { id: contato.id } });

    // sem confirmar, recusa
    await expect(restaurarBackup(r.arquivo, { confirmar: false })).rejects.toThrow(/confirmar/);

    const volta = await restaurarBackup(r.arquivo, { confirmar: true });
    expect(volta.tabelas).toBeGreaterThan(0);
    expect(volta.linhas).toBeGreaterThan(0);
    expect(volta.anexos).toBe(1);

    const contatoVolta = await prisma.contact.findUniqueOrThrow({ where: { id: contato.id } });
    expect(contatoVolta.name).toBe("Cifrado Backup");
    expect(contatoVolta.document).toBe(CPF); // o prisma estendido decifra o valor restaurado

    const anexoVolta = await prismaBase.attachment.findFirstOrThrow({ where: { path: REL_ANEXO } });
    expect(anexoVolta.fileName).toBe("doc.pdf");
    expect(readFileSync(path.join(process.env.STORAGE_DIR!, "2026", "11", REL_ANEXO.split("/").pop()!)).toString()).toBe(CONTEUDO_ANEXO);

    expect(await ultimoBackup()).not.toBeNull();
  });
});
