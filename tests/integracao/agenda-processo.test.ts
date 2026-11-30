// S12: `npm run agenda` sai com o código certo mesmo com um handle aberto (socket que sobrou, por
// exemplo depois de um erro solto). Teste de processo: roda o tsx de verdade.
// Spec 14: sem prazo fixo para o processo inteiro. Subir o tsx e o Prisma pode demorar com a máquina carregada
// (PRONTO_MS, generoso); o que o teste prova é o que vem depois de o filho imprimir o resultado da rotina: ele
// precisa sair sozinho em SAIDA_MS. Um processo pendurado no socket nunca sai e é morto (status null).
import { spawn } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const raiz = path.resolve(__dirname, "..", "..");
const tsx = path.join(raiz, "node_modules", "tsx", "dist", "cli.mjs");
const PRONTO_MS = 120_000;
const SAIDA_MS = 15_000;

/** Roda a fixture; `marca` é a linha que o filho imprime ao terminar a rotina (a partir dela, corre SAIDA_MS). */
function rodar(modo: "ok" | "solto", marca: string): Promise<{ status: number | null; saida: string }> {
  return new Promise((resolve) => {
    const filho = spawn(process.execPath, [tsx, path.join("tests", "fixtures", "agenda-socket.ts"), modo], { cwd: raiz, env: { ...process.env, DATABASE_URL: "file:./test.db" } });
    let saida = "";
    let pronto = false;
    let prazo = setTimeout(() => filho.kill(), PRONTO_MS);
    const ler = (b: Buffer) => {
      saida += b.toString("utf8");
      if (!pronto && saida.includes(marca)) {
        pronto = true;
        clearTimeout(prazo);
        prazo = setTimeout(() => filho.kill(), SAIDA_MS);
      }
    };
    filho.stdout.on("data", ler);
    filho.stderr.on("data", ler);
    filho.on("close", (status) => {
      clearTimeout(prazo);
      resolve({ status, saida });
    });
  });
}

const LIMITE_DO_TESTE = PRONTO_MS + SAIDA_MS + 10_000;

describe("S12: npm run agenda termina com o código de saída certo", () => {
  it("rotina que deixa um socket aberto: o comando termina com código 0", async () => {
    const r = await rodar("ok", "teste:socket-aberto:ok · socket aberto de propósito");
    expect(r.saida).toContain("teste:socket-aberto:ok · socket aberto de propósito");
    expect(r.status).toBe(0);
  }, LIMITE_DO_TESTE);

  it("erro solto depois da rotina, com o socket aberto: loga e termina com código 1", async () => {
    const r = await rodar("solto", "Agenda: erro não tratado");
    expect(r.saida).toContain("Agenda: erro não tratado");
    expect(r.status).toBe(1);
  }, LIMITE_DO_TESTE);
});
