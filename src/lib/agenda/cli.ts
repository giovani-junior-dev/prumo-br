// `npm run agenda` (scripts/agenda.ts): roda as rotinas uma vez e sai. Separado do script para o
// teste de processo poder rodar o mesmo caminho com uma rotina própria.
import { ativarWal, prisma } from "@/lib/db";
import { rodarVencidas, rotinas, type Rotina } from "./index";

/** Rotinas pedidas na linha de comando (`npm run agenda -- <chave>...`); sem chave, todas (spec 14, F19). */
export function escolherRotinas(chaves: string[]): Rotina[] | undefined {
  if (!chaves.length) return undefined;
  const todas = new Map(rotinas().map((r) => [r.chave, r]));
  const faltando = chaves.filter((c) => !todas.has(c));
  if (faltando.length) throw new Error(`Rotina desconhecida: ${faltando.join(", ")}. Existem: ${[...todas.keys()].join(", ")}.`);
  return chaves.map((c) => todas.get(c)!);
}
import { protegerProcesso } from "./processo";

/**
 * Uma rodada da agenda, com o processo protegido (erro solto é logado e vira código 1). Código de
 * saída 1 se alguma rotina terminou com erro.
 */
export async function executarAgenda(lista?: Rotina[]) {
  protegerProcesso();
  try {
    await ativarWal(); // spec 14 (F18)
    const resultados = await rodarVencidas(new Date(), lista);
    for (const r of resultados) console.log(`${r.status.padEnd(7)} ${r.chave} · ${r.mensagem}`);
    if (resultados.some((r) => r.status === "ERRO")) process.exitCode = 1;
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch((e) => console.error("Agenda: falha ao fechar o banco.", e));
    // Sai já: um handle que sobrou (socket depois de uma queda, timer) não pode deixar o cron pendurado.
    process.exit(process.exitCode ?? 0);
  }
}
