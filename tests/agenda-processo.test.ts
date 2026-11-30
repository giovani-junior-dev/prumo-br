// Rodada 4 (B4): `npm run agenda` loga erro solto de rede e segue, com código de saída 1.
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { protegerProcesso } from "@/lib/agenda/processo";

function processoFalso() {
  const p = new EventEmitter() as EventEmitter & { exitCode?: number | string | null };
  p.exitCode = undefined;
  return p;
}

describe("B4: protegerProcesso", () => {
  it("erro não tratado (ECONNRESET de um socket) é logado com a pilha e marca saída 1, sem derrubar", () => {
    const p = processoFalso();
    const logs: unknown[][] = [];
    protegerProcesso(p, (...a) => logs.push(a));
    const erro = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    expect(() => p.emit("uncaughtException", erro)).not.toThrow();
    expect(p.exitCode).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(erro);
  });

  it("promessa rejeitada sem catch também é logada e marca saída 1", () => {
    const p = processoFalso();
    const logs: unknown[][] = [];
    protegerProcesso(p, (...a) => logs.push(a));
    p.emit("unhandledRejection", new Error("falhou longe"));
    expect(p.exitCode).toBe(1);
    expect(String(logs[0]?.[0])).toMatch(/não tratad/);
  });

  it("a função devolvida tira os handlers", () => {
    const p = processoFalso();
    const tirar = protegerProcesso(p, () => undefined);
    expect(p.listenerCount("uncaughtException")).toBe(1);
    tirar();
    expect(p.listenerCount("uncaughtException")).toBe(0);
    expect(p.listenerCount("unhandledRejection")).toBe(0);
  });
});
