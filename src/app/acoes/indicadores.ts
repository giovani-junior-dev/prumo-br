"use server";
// Painel de indicadores: cada usuário (inclusive leitura) guarda a própria escolha de métricas.
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { parseMetrics } from "@/lib/contabil/indicadores";
import { CHAVE_METRICAS } from "@/lib/servicos/relatorios/indicadores";

export const salvarMetricas = acao("TODOS", async (fd, u) => {
  const value = JSON.stringify(parseMetrics(fd.getAll("metricas").map(String).join(",")));
  await prisma.userPreference.upsert({ where: { userId_key: { userId: u.id, key: CHAVE_METRICAS } }, create: { userId: u.id, key: CHAVE_METRICAS, value }, update: { value } });
  revalidatePath("/relatorios/indicadores");
  return { ok: "Métricas guardadas." };
});
