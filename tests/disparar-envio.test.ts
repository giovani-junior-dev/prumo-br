import { afterEach, describe, expect, it, vi } from "vitest";
import { dispararEnvio } from "@/lib/email";

afterEach(() => vi.restoreAllMocks());

describe("dispararEnvio", () => {
  it("uma chamada executa enviar uma vez", async () => {
    const enviar = vi.fn().mockResolvedValue(undefined);
    await dispararEnvio({ enviar, forcar: true });
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it("chamadas durante um envio rodando viram uma só nova execução, nunca simultâneas", async () => {
    let ativas = 0;
    let maxAtivas = 0;
    let liberar!: () => void;
    const primeira = new Promise<void>((r) => (liberar = r));
    const enviar = vi.fn().mockImplementation(async () => {
      ativas++;
      maxAtivas = Math.max(maxAtivas, ativas);
      if (enviar.mock.calls.length === 1) await primeira;
      ativas--;
    });
    const a = dispararEnvio({ enviar, forcar: true });
    const b = dispararEnvio({ enviar, forcar: true });
    const c = dispararEnvio({ enviar, forcar: true });
    liberar();
    await Promise.all([a, b, c]);
    expect(enviar).toHaveBeenCalledTimes(2);
    expect(maxAtivas).toBe(1);
  });

  it("enviar que rejeita não lança, registra o erro e a chamada seguinte roda", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const enviar = vi.fn().mockRejectedValueOnce(new Error("falhou")).mockResolvedValue(undefined);
    await expect(dispararEnvio({ enviar, forcar: true })).resolves.toBeUndefined();
    expect(erro).toHaveBeenCalledWith("E-mail: falha no envio imediato.", expect.any(Error));
    await dispararEnvio({ enviar, forcar: true });
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it("sem forcar e com NODE_ENV=test não chama enviar", async () => {
    const enviar = vi.fn().mockResolvedValue(undefined);
    await dispararEnvio({ enviar });
    expect(enviar).not.toHaveBeenCalled();
  });
});
