import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// O App Router usa o React embutido no Next (next/dist/compiled), não o de node_modules/react-dom.
// O do Next 15.5 (19.2.0-canary) tem o bug do React #35210: quando um filho suspende e resolve num
// microtask durante a hidratação (ex.: chunk de um client component ainda carregando), o React repete
// o elemento host pai sem voltar o cursor de hidratação nem manter a flag Forked. Resultado: erro #418
// (o cursor já está no primeiro filho) ou useId diferente do servidor. Corrigido no React 19.3.0
// (PRs #35494 e #35518). Este teste confere o React que o build realmente usa.

const FORKED = 1048576;
const compilado = path.resolve(__dirname, "..", "node_modules", "next", "dist", "compiled");
const arquivos = ["react-dom", "react-dom-experimental"]
  .flatMap((pacote) =>
    ["react-dom-client.production.js", "react-dom-client.development.js", "react-dom-profiling.profiling.js", "react-dom-profiling.development.js"].map((f) =>
      path.join(compilado, pacote, "cjs", f),
    ),
  )
  .filter((f) => fs.existsSync(f));

function casoHostDoReplay(texto: string): string {
  const inicio = texto.indexOf("function replaySuspendedUnitOfWork(");
  const fim = texto.indexOf("function throwAndUnwindWorkLoop(", inicio);
  expect(inicio, "replaySuspendedUnitOfWork não encontrado").toBeGreaterThan(-1);
  const corpo = texto.slice(inicio, fim);
  const caso = corpo.indexOf("case 5:");
  return corpo.slice(caso, corpo.indexOf("default:", caso));
}

describe("React embutido no Next: hidratação ao repetir elemento host que suspendeu", () => {
  it("encontra os arquivos do react-dom embutido", () => {
    expect(arquivos.map((f) => path.basename(f))).toContain("react-dom-client.production.js");
  });

  for (const arquivo of arquivos) {
    const nome = path.relative(compilado, arquivo).replace(/\\/g, "/");
    describe(nome, () => {
      const texto = fs.readFileSync(arquivo, "utf8");

      it("volta o cursor de hidratação para o próprio elemento antes de repetir (React #35494)", () => {
        const caso = casoHostDoReplay(texto);
        expect(caso).toContain("popToNextHostParent(");
        expect(caso).toMatch(/nextHydratableInstance = [\w$]+\.stateNode/);
      });

      it("mantém a flag Forked ao reiniciar o trabalho, para o useId bater com o servidor (React #35518)", () => {
        const reset = texto.match(/workInProgress\.flags &= (\d+);/);
        const criar = texto.match(/workInProgress\.flags = current\.flags & (\d+);/);
        expect(reset, "resetWorkInProgress não encontrado").not.toBeNull();
        expect(criar, "createWorkInProgress não encontrado").not.toBeNull();
        expect(Number(reset![1]) & FORKED).toBe(FORKED);
        expect(Number(criar![1]) & FORKED).toBe(FORKED);
      });
    });
  }
});
