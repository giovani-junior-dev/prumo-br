// Apoio dos testes das prévias do importador (spec 14, R33): a action devolve { previa } ou o erro.
import type { ActionState } from "@/lib/acao";
import type { Previa } from "@/lib/importar/servidor";

/** A prévia da resposta; o erro da action vira exceção, como antes. */
export async function previaDe(resposta: Promise<{ previa: Previa } | ActionState>): Promise<Previa> {
  const r = await resposta;
  if (r && "previa" in r) return r.previa;
  throw new Error(r?.error ?? "A prévia não voltou.");
}
