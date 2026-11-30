// Limite de frequência guardado no banco (vale entre processos): conta as tentativas de uma chave
// dentro da janela. Ao registrar uma tentativa, saem as de qualquer chave com mais de 1 dia (F4: o
// banco não cresce com chaves que nunca mais voltam).
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";

const DIA_MS = 24 * 60 * 60_000;

const desde = (agora: Date, janelaMs: number) => new Date(agora.getTime() - janelaMs);

export async function tentativas(chave: string, janelaMs: number, agora = new Date()): Promise<number> {
  return prisma.rateLimitHit.count({ where: { key: chave, at: { gt: desde(agora, janelaMs) } } });
}

/** Grava uma tentativa e devolve o id dela. */
export async function registrarTentativa(chave: string, agora = new Date()): Promise<string> {
  const [, hit] = await prisma.$transaction([
    prisma.rateLimitHit.deleteMany({ where: { at: { lt: desde(agora, DIA_MS) } } }),
    prisma.rateLimitHit.create({ data: { key: chave, at: agora } }),
  ]);
  return hit.id;
}

/**
 * Registra antes de conferir (R4) e devolve o id da tentativa quando ela cabe no limite da janela
 * (contando esta). Pedidos em paralelo se veem uns aos outros; nenhum passa do limite por ter
 * conferido antes. Fora do limite, a tentativa sai e volta null: quem insiste não enche o banco (F16).
 */
export async function registrarDentroDoLimite(chave: string, janelaMs: number, limite: number, agora = new Date()): Promise<string | null> {
  const id = await registrarTentativa(chave, agora);
  if ((await tentativas(chave, janelaMs, agora)) <= limite) return id;
  await apagarTentativa(id);
  return null;
}

export async function apagarTentativa(id: string) {
  await prisma.rateLimitHit.deleteMany({ where: { id } });
}

/** As falhas da chave na janela, da mais recente para a mais antiga. */
const falhasDe = (chave: string, janelaMs: number, agora: Date) =>
  prisma.rateLimitHit.findMany({ where: { key: chave, at: { gt: desde(agora, janelaMs) } }, select: { id: true, at: true }, orderBy: [{ at: "desc" }, { id: "desc" }] });

const fimDaEspera = (falhas: { at: Date }[], atraso: (n: number) => number) => (falhas.length ? falhas[0].at.getTime() + atraso(falhas.length) : 0);

/** Quanto falta (ms) para a vaga da chave: a falha mais recente na janela + atraso(quantas falhas há). */
export async function esperaDaVaga(chave: string, janelaMs: number, atraso: (n: number) => number, agora = new Date()): Promise<number> {
  return Math.max(0, fimDaEspera(await falhasDe(chave, janelaMs, agora), atraso) - agora.getTime());
}

/** Posse esquecida (processo que caiu entre a reserva e a conferência) vence depois disto. */
const POSSE_MAXIMA_MS = 60_000;

/**
 * Reserva a vaga da chave (F1, F9). A vaga conta só falhas confirmadas (registrarFalha); pedido
 * recusado não grava nada. A posse da vaga é uma linha com id próprio da falha mais recente: o banco
 * aceita uma só (chave primária), então em paralelo só um pedido confere a senha por vaga. Depois da
 * conferência: falha → registrarFalha (a vaga seguinte é a da falha nova, depois do atraso); acerto →
 * liberarVaga (a vaga volta a valer na hora).
 */
export async function reservarVaga(chave: string, janelaMs: number, atraso: (n: number) => number, agora = new Date()): Promise<{ posse: string } | { esperaMs: number }> {
  const falhas = await falhasDe(chave, janelaMs, agora);
  const esperaMs = fimDaEspera(falhas, atraso) - agora.getTime();
  if (esperaMs > 0) return { esperaMs };
  const posse = `vaga:${createHash("sha256").update(`${chave}|${falhas[0]?.id ?? "-"}`).digest("base64url")}`;
  await prisma.rateLimitHit.deleteMany({ where: { id: posse, at: { lt: desde(agora, POSSE_MAXIMA_MS) } } });
  try {
    await prisma.rateLimitHit.create({ data: { id: posse, key: `${chave}:posse`, at: agora } });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { esperaMs: 1_000 }; // outro pedido ficou com esta vaga
    throw e;
  }
  return { posse };
}

/** Falha confirmada (a senha foi conferida e não bateu): conta para a vaga da chave. */
export const registrarFalha = (chave: string, agora = new Date()) => registrarTentativa(chave, agora);

/** Acerto: devolve a vaga, que volta a valer na hora. */
export const liberarVaga = (posse: string) => apagarTentativa(posse);
