import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DadosInstalacao } from "@/lib/servicos/instalacao";

const raiz = path.resolve(__dirname, "..", "..");
const dbPath = path.join(raiz, "prisma", "test-instalacao.db");

const DADOS_BASE: DadosInstalacao = {
  name: "Empresa Teste",
  legalName: "Empresa Teste Ltda.",
  cnpj: "12.345.678/0001-95",
  email: "contato@empresa.example",
  phone: "(11) 3333-4444",
  address: "Rua das Flores, 100",
  city: "São Paulo",
  state: "SP",
  zip: "01000-000",
  timezone: "America/Sao_Paulo",
  fiscalYearStart: 1,
  adminNome: "Admin Teste",
  adminEmail: "admin@empresa.example",
  adminSenha: "SenhaForte123",
  adminConfirmarSenha: "SenhaForte123",
};

let prisma: (typeof import("@/lib/db"))["prisma"];
let instalar: (typeof import("@/lib/servicos/instalacao"))["instalar"];
let precisaInstalar: (typeof import("@/lib/servicos/instalacao"))["precisaInstalar"];
let databaseUrlAnterior: string | undefined;

beforeAll(async () => {
  databaseUrlAnterior = process.env.DATABASE_URL;
  await (globalThis as { prisma?: { $disconnect: () => Promise<void> } }).prisma?.$disconnect();
  delete (globalThis as { prisma?: unknown }).prisma;
  vi.resetModules();

  process.env.DATABASE_URL = "file:./test-instalacao.db";
  rmSync(dbPath, { force: true });
  for (const resto of ["-journal", "-wal", "-shm"]) rmSync(dbPath + resto, { force: true });
  execSync("npx prisma db push --skip-generate", {
    cwd: raiz,
    env: { ...process.env, DATABASE_URL: "file:./test-instalacao.db" },
    stdio: "pipe",
  });
  ({ prisma } = await import("@/lib/db"));
  ({ instalar, precisaInstalar } = await import("@/lib/servicos/instalacao"));
});

afterAll(async () => {
  await prisma?.$disconnect();
  delete (globalThis as { prisma?: unknown }).prisma;
  vi.resetModules();
  if (databaseUrlAnterior === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = databaseUrlAnterior;
  }
  rmSync(dbPath, { force: true });
  for (const resto of ["-journal", "-wal", "-shm"]) rmSync(dbPath + resto, { force: true });
});

describe("instalação (integração)", () => {
  it("em corrida paralela, apenas uma instalação conclui e a outra recebe 'Instalação já concluída.'", async () => {
    expect(await precisaInstalar()).toBe(true);

    const resultados = await Promise.allSettled([
      instalar(DADOS_BASE),
      instalar({ ...DADOS_BASE, adminEmail: "outro@empresa.example" }),
    ]);

    const ok = resultados.filter((r) => r.status === "fulfilled");
    const erros = resultados.filter((r): r is PromiseRejectedResult => r.status === "rejected");

    expect(ok).toHaveLength(1);
    expect(erros).toHaveLength(1);
    expect((erros[0].reason as Error).message).toBe("Instalação já concluída.");

    expect(await precisaInstalar()).toBe(false);
    expect(await prisma.user.count()).toBe(1);
    const company = await prisma.company.findUnique({ where: { id: "empresa" } });
    expect(company?.demo).toBe(false);
    const inst = await prisma.instalacao.findUnique({ where: { id: "unica" } });
    expect(inst?.usadoEm).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { entity: "Instalacao", summary: "Instalação concluída" } });
    expect(audit).not.toBeNull();
  });

  it("recusa nova instalação após concluída", async () => {
    await expect(instalar(DADOS_BASE)).rejects.toThrow("Instalação já concluída.");
  });
});
