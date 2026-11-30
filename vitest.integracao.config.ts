import { defineConfig } from "vitest/config";
import path from "node:path";

// Testes de integração: rodam contra prisma/test.db, um arquivo por vez.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/integracao/**/*.test.ts"],
    environment: "node",
    pool: "threads",
    poolOptions: { threads: { singleThread: true } },
    fileParallelism: false,
    env: {
      DATABASE_URL: "file:./test.db",
      // Cofre dos dados: chave fixa de teste (32 bytes em base64) para nenhum teste gravar o arquivo.
      PRUMO_CHAVE_DADOS: "5fe4OY3W/J6FVuy7YhGcD1owMfl4AS0MSruDGYzXVTQ=",
    },
    // setup.ts recria o banco uma vez; sessao.ts simula o usuário logado em cada arquivo.
    globalSetup: ["tests/integracao/setup.ts"],
    setupFiles: ["tests/integracao/sessao.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
