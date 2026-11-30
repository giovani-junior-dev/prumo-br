import type { NextConfig } from "next";
import path from "node:path";
import { CABECALHOS_SEGURANCA } from "./src/lib/cabecalhos";

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(__dirname),
  serverExternalPackages: ["@prisma/client", "bcryptjs", "@node-rs/argon2"],
  async headers() {
    return [{ source: "/:path*", headers: CABECALHOS_SEGURANCA }];
  },
  // Next 16.3+: sem isso o `next dev` cria AGENTS.md na raiz quando detecta um agente de IA.
  agentRules: false,
  experimental: {
    // Acima do CSV de 5 MB (mais o envelope multipart): quem recusa o arquivo grande é a action, com a mensagem
    // em português, e não o Next com 413. Toda action que recebe arquivo confere o próprio limite (spec 14, R33).
    serverActions: { bodySizeLimit: "6mb" },
  },
};

export default nextConfig;
