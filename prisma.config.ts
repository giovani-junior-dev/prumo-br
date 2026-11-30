// Configuração do Prisma CLI (spec 13, Z11). Substitui package.json#prisma, que o Prisma 7 remove.
// Com este arquivo o CLI não carrega mais o .env sozinho: ele é lido aqui, sem sobrescrever o que já
// está no ambiente (os testes de integração passam DATABASE_URL=file:./test.db).
import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";
import { gerarSchema } from "./scripts/schema-banco.mjs";

if (existsSync(".env") && typeof process.loadEnvFile === "function") process.loadEnvFile(".env");

const schema = gerarSchema({
  url: process.env.DATABASE_URL || "file:./dev.db",
});

export default defineConfig({
  schema,
  migrations: { seed: "tsx prisma/seed.ts" },
});
