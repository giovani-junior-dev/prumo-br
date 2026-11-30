// Spec 02, fase 2: anexos em disco (STORAGE_DIR de teste), rotas de API com papel.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma } from "@/lib/db";
import { POST } from "@/app/api/anexos/route";
import { DELETE, GET } from "@/app/api/anexos/[id]/route";
import { sanitizarNome } from "@/lib/anexos";
import { comoUsuario } from "./sessao";

const pasta = mkdtempSync(path.join(tmpdir(), "prumo-anexos-"));
beforeAll(() => {
  process.env.STORAGE_DIR = pasta;
});
afterAll(async () => {
  delete process.env.STORAGE_DIR;
  rmSync(pasta, { recursive: true, force: true });
  await prisma.$disconnect();
});

const PDF = Buffer.from("%PDF-1.4\n% anexo de teste\n");

async function enviar(nome: string, bytes: Buffer | Uint8Array, ownerId = "doc-1", ownerType = "Document") {
  const fd = new FormData();
  fd.set("ownerType", ownerType);
  fd.set("ownerId", ownerId);
  fd.set("arquivo", new File([new Uint8Array(bytes)], nome));
  return POST(new Request("http://localhost/api/anexos", { method: "POST", body: fd }));
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (id: string, method = "GET") => new Request(`http://localhost/api/anexos/${id}`, { method });

describe("anexos", () => {
  it("FINANCEIRO envia: grava em STORAGE_DIR/aaaa/mm/<id> com sha256", async () => {
    await comoUsuario("FINANCEIRO");
    const r = await enviar("Nota fiscal.pdf", PDF);
    expect(r.status).toBe(201);
    const a = await r.json();
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } });
    const agora = new Date();
    expect(row.path).toBe(`${agora.getUTCFullYear()}/${String(agora.getUTCMonth() + 1).padStart(2, "0")}/${row.id}`);
    expect(row).toMatchObject({ ownerType: "Document", ownerId: "doc-1", fileName: "Nota fiscal.pdf", mime: "application/pdf", size: PDF.length, status: "ATTACHED" });
    expect(row.sha256).toBe(createHash("sha256").update(PDF).digest("hex"));
    expect(row.uploadedBy).toBe((await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })).name);
    expect(readFileSync(path.join(pasta, row.path))).toEqual(PDF);
  });

  it("leitura: LEITURA abre PDF inline e CSV como download; sem sessão 401", async () => {
    await comoUsuario("ADMIN");
    const pdf = await (await enviar("a.pdf", PDF)).json();
    const csv = await (await enviar("lista.csv", Buffer.from("a;b\n1;2\n"))).json();
    await comoUsuario("LEITURA");
    const r = await GET(req(pdf.id), params(pdf.id));
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toBe("application/pdf");
    expect(r.headers.get("Content-Disposition")).toMatch(/^inline/);
    expect(Buffer.from(await r.arrayBuffer())).toEqual(PDF);
    const c = await GET(req(csv.id), params(csv.id));
    expect(c.headers.get("Content-Disposition")).toMatch(/^attachment; filename="lista.csv"/);
    await comoUsuario(null);
    expect((await GET(req(pdf.id), params(pdf.id))).status).toBe(401);
  });

  it("LEITURA não envia nem exclui", async () => {
    await comoUsuario("ADMIN");
    const a = await (await enviar("x.pdf", PDF)).json();
    await comoUsuario("LEITURA");
    expect((await enviar("y.pdf", PDF)).status).toBe(403);
    expect((await DELETE(req(a.id, "DELETE"), params(a.id))).status).toBe(403);
  });

  it("recusa arquivo de 11 MB e tipo .exe", async () => {
    await comoUsuario("FINANCEIRO");
    const grande = await enviar("grande.pdf", new Uint8Array(11 * 1024 * 1024));
    expect(grande.status).toBe(413);
    expect(await grande.text()).toBe("Arquivo maior que 10 MB.");
    const exe = await enviar("programa.exe", Buffer.from("MZ"));
    expect(exe.status).toBe(400);
    expect(await exe.text()).toMatch(/^Tipo de arquivo não permitido/);
    expect(await prisma.attachment.count({ where: { fileName: { in: ["grande.pdf", "programa.exe"] } } })).toBe(0);
  });

  it("excluir apaga o registro e o arquivo", async () => {
    await comoUsuario("FINANCEIRO");
    const a = await (await enviar("apagar.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]))).json();
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } });
    expect(existsSync(path.join(pasta, row.path))).toBe(true);
    expect((await DELETE(req(a.id, "DELETE"), params(a.id))).status).toBe(204);
    expect(existsSync(path.join(pasta, row.path))).toBe(false);
    expect(await prisma.attachment.findUnique({ where: { id: a.id } })).toBeNull();
    expect((await GET(req(a.id), params(a.id))).status).toBe(404);
  });

  it("nome do arquivo é sanitizado", () => {
    expect(sanitizarNome("../../etc/se:nha?.pdf")).toBe("se_nha_.pdf");
    expect(sanitizarNome("C:\\pasta\\Relatório final.xlsx")).toBe("Relatório final.xlsx");
    expect(sanitizarNome("")).toBe("arquivo");
  });
});
