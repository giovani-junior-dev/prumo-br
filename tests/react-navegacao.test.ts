import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Navegação no cliente que às vezes não trocava de tela (o pedido RSC voltava 200, sem erro).
// Causa: bug do React #35821, corrigido no React 19.3 pelo PR #36134. O React embutido no Next 15.5
// (19.2.0-canary) descarta um "ping" que chega de forma síncrona durante o render quando a raiz está
// em RootSuspendedWithDelay. Na navegação, o ping vem do chunk do Flight em "resolved_model": o
// then() dele inicializa o chunk e chama o ping na hora. As lanes da transição ficam marcadas como
// suspensas, sem ping, e nada mais agenda o render: a URL e a tela ficam na página antiga.
// Este teste confere o React que o build realmente usa (next/dist/compiled), não o código da branch.

const compilado = path.resolve(__dirname, "..", "node_modules", "next", "dist", "compiled");
const arquivos = ["react-dom", "react-dom-experimental"]
  .flatMap((pacote) =>
    ["react-dom-client.production.js", "react-dom-client.development.js", "react-dom-profiling.profiling.js", "react-dom-profiling.development.js"].map((f) =>
      path.join(compilado, pacote, "cjs", f),
    ),
  )
  .filter((f) => fs.existsSync(f));

function corpoDoPing(texto: string): string {
  const inicio = texto.indexOf("function pingSuspendedRoot(");
  expect(inicio, "pingSuspendedRoot não encontrado").toBeGreaterThan(-1);
  return texto.slice(inicio, texto.indexOf("function retryTimedOutBoundary(", inicio));
}

describe("React embutido no Next: ping síncrono durante o render (React #36134)", () => {
  it("encontra os arquivos do react-dom embutido", () => {
    expect(arquivos.map((f) => path.basename(f))).toContain("react-dom-client.production.js");
  });

  for (const arquivo of arquivos) {
    const nome = path.relative(compilado, arquivo).replace(/\\/g, "/");
    it(`${nome}: dentro do render, anota as lanes pingadas em vez de descartar o ping`, () => {
      const ping = corpoDoPing(fs.readFileSync(arquivo, "utf8"));
      expect(ping).toMatch(/\?\s*prepareFreshStack\(root, 0\)\s*:\s*\(workInProgressRootPingedLanes \|= pingedLanes\)\s*:\s*\(workInProgressRootPingedLanes \|= pingedLanes\)/);
    });
  }
});
