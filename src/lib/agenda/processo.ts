// Proteção do processo de `npm run agenda` (rodada 4, B4): erro de rede solto (socket que cai depois
// de a rotina tratar a queda) não pode derrubar o processo no meio das outras rotinas.
import type { EventEmitter } from "node:events";

type Processo = EventEmitter & { exitCode?: number | string | null };

/**
 * Registra handlers de `uncaughtException` e `unhandledRejection` que logam o erro com a pilha e marcam
 * o código de saída 1 (o cron vê a falha; erro de programação não some), sem derrubar a rodada.
 * Devolve a função que tira os handlers.
 */
export function protegerProcesso(proc: Processo = process, log: (...a: unknown[]) => void = console.error): () => void {
  const excecao = (e: unknown) => {
    proc.exitCode = 1;
    log("Agenda: erro não tratado; a rodada continua e o processo termina com código 1.", e);
  };
  const rejeicao = (motivo: unknown) => {
    proc.exitCode = 1;
    log("Agenda: promessa rejeitada não tratada; a rodada continua e o processo termina com código 1.", motivo);
  };
  proc.on("uncaughtException", excecao);
  proc.on("unhandledRejection", rejeicao);
  return () => {
    proc.off("uncaughtException", excecao);
    proc.off("unhandledRejection", rejeicao);
  };
}
