// Painel de indicadores: escolha de métricas guardada por usuário em UserPreference.
import { prisma } from "@/lib/db";
import { parseMetrics, type IndicatorKey } from "@/lib/contabil/indicadores";

export const CHAVE_METRICAS = "relatorios:indicadores";

/** Métricas que o usuário guardou; sem escolha guardada, o padrão. */
export async function metricasDoUsuario(userId: string): Promise<IndicatorKey[]> {
  const p = await prisma.userPreference.findUnique({ where: { userId_key: { userId, key: CHAVE_METRICAS } } });
  try {
    const v: unknown = JSON.parse(p?.value ?? "[]");
    return parseMetrics(Array.isArray(v) ? v.filter((x) => typeof x === "string").join(",") : "");
  } catch {
    return parseMetrics("");
  }
}
