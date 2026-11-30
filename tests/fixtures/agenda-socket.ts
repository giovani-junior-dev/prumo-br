// Fixture do teste de processo S12: roda executarAgenda (o mesmo caminho do `npm run agenda`) com uma
// rotina que deixa um servidor TCP aberto, como um socket que sobra depois de uma queda.
// Modo "ok": a rotina termina bem. Modo "solto": além do socket, um erro estoura fora da rotina.
import net from "node:net";
import { executarAgenda } from "../../src/lib/agenda/cli";

const modo = process.argv[2] ?? "ok";

void executarAgenda([
  {
    chave: `teste:socket-aberto:${modo}`,
    titulo: "Deixa um socket aberto",
    async rodar() {
      const aberto = net.createServer();
      await new Promise<void>((r) => aberto.listen(0, "127.0.0.1", () => r()));
      if (modo === "solto") setImmediate(() => {
        throw Object.assign(new Error("read ECONNRESET (simulado)"), { code: "ECONNRESET" });
      });
      return "socket aberto de propósito";
    },
  },
]);
