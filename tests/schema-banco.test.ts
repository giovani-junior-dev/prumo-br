import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gerarSchema, providerDaUrl } from "../scripts/schema-banco.mjs";

const pastas: string[] = [];

function criarRaizComSchema(envConteudo?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prumo-schema-"));
  pastas.push(dir);
  fs.mkdirSync(path.join(dir, "prisma"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "prisma", "schema.prisma"),
    [
      "generator client {",
      '  provider = "prisma-client-js"',
      "}",
      "",
      "datasource db {",
      '  provider = "sqlite"',
      '  url      = env("DATABASE_URL")',
      "}",
      "",
      "model User {",
      "  id String @id",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  if (envConteudo !== undefined) {
    fs.writeFileSync(path.join(dir, ".env"), envConteudo, "utf8");
  }
  return dir;
}

afterEach(() => {
  for (const dir of pastas.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("providerDaUrl", () => {
  it("retorna sqlite para URL file:", () => {
    expect(providerDaUrl("file:./dev.db")).toBe("sqlite");
    expect(providerDaUrl("file:/dados/prumo.db")).toBe("sqlite");
  });

  it("retorna postgresql para URL postgres:// ou postgresql://", () => {
    expect(providerDaUrl("postgres://user:pass@localhost:5432/prumo")).toBe("postgresql");
    expect(providerDaUrl("postgresql://user:pass@db:5432/prumo")).toBe("postgresql");
  });

  it("lança erro claro para outro esquema como mysql:// ou URL ausente", () => {
    expect(() => providerDaUrl("mysql://user:pass@localhost:3306/prumo")).toThrow(/sqlite|postgresql/i);
    expect(() => providerDaUrl("")).toThrow(/DATABASE_URL/i);
    expect(() => providerDaUrl(undefined)).toThrow(/DATABASE_URL/i);
  });
});

describe("gerarSchema", () => {
  it("gera prisma/schema.gerado.prisma na mesma pasta do schema.prisma trocando apenas o provider do datasource", () => {
    const raiz = criarRaizComSchema();
    const original = fs.readFileSync(path.join(raiz, "prisma", "schema.prisma"), "utf8");

    const destino = gerarSchema({ raiz, url: "postgresql://prumo:senha@db:5432/prumo" });

    expect(path.dirname(destino)).toBe(path.join(raiz, "prisma"));
    expect(destino).toBe(path.join(raiz, "prisma", "schema.gerado.prisma"));
    expect(fs.existsSync(destino)).toBe(true);

    const gerado = fs.readFileSync(destino, "utf8");
    expect(gerado).toContain('provider = "prisma-client-js"');
    expect(gerado).toContain('provider = "postgresql"');
    expect(gerado.replace('provider = "postgresql"', 'provider = "sqlite"')).toBe(original);
  });

  it("lê DATABASE_URL do .env quando url não é passada", () => {
    const anterior = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const raiz = criarRaizComSchema('DATABASE_URL="postgresql://prumo:123@localhost:5432/prumo"\n');
      const destino = gerarSchema({ raiz });
      const gerado = fs.readFileSync(destino, "utf8");
      expect(gerado).toContain('provider = "postgresql"');
    } finally {
      if (anterior !== undefined) process.env.DATABASE_URL = anterior;
    }
  });
});
