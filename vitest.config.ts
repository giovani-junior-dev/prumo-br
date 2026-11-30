import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // Integração tem config própria (vitest.integracao.config.ts), com banco de teste.
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/integracao/**", "node_modules/**"],
    environment: "node",
    // next-auth importa "next/server" sem extensão (ESM); inline deixa o Vite resolver (tests/proxy.test.ts).
    server: { deps: { inline: ["next-auth"] } },
    env: {
      // Cofre dos dados: chave fixa de teste (32 bytes em base64) para nenhum teste gravar o arquivo.
      PRUMO_CHAVE_DADOS: "5fe4OY3W/J6FVuy7YhGcD1owMfl4AS0MSruDGYzXVTQ=",
    },
  },
});
