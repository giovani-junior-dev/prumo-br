// Carregado pelo Next 15 ao subir o servidor. Liga a agenda de rotinas automáticas só no runtime
// Node, fora do `next build` e quando AGENDA_DESLIGADA não é 1 (várias instâncias: desligue aqui e
// use `npm run agenda` no cron; a trava em JobRun evita execução dupla de qualquer forma).
import { ChaveErrada } from "@/lib/cofre";
import { senhaDeExemplo } from "@/lib/servidor-boot";
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE === "phase-production-build") return;
    // T7: senha de exemplo do docker/exemplo.env em produção — a subida encerra antes de abrir o banco.
    if (senhaDeExemplo(process.env)) {
      console.error("Prumo não sobe: a senha do banco ainda é a de exemplo (troque-…). Defina POSTGRES_PASSWORD no .env.");
      process.exit(1);
    }
    // Spec 14 (R2): sem segredo próprio, o processo encerra (o Next só registraria o erro e seguiria no 500).
    try {
      (await import("./auth.config")).conferirSegredo();
    } catch (e) {
      console.error(`Prumo não sobe: ${(e as Error).message}`);
      process.exit(1);
    }
    if (process.env.NODE_ENV === "production" && !process.env.PROXY_CONFIAVEIS)
      console.warn(
        "Prumo: PROXY_CONFIAVEIS não definido. O X-Forwarded-For é ignorado e não há limite por IP: o login conta só com a vaga por conta e o cookie de dispositivo. Atrás de proxy, defina PROXY_CONFIAVEIS (ver README).",
      );
    // Cofre dos dados: a chave errada para a subida (nunca "dados sumiram" em silêncio) e a migração
    // cifra os campos antigos na primeira subida.
    try {
      const { conferirChave, migrarCifragem } = await import("./lib/servicos/cifragem");
      await conferirChave();
      await migrarCifragem();
    } catch (e) {
      if (e instanceof ChaveErrada) {
        console.error(`Prumo não sobe: ${(e as Error).message}`);
        process.exit(1);
      }
      console.error("Prumo: cofre dos dados:", e);
    }
    await (await import("./lib/db")).ativarWal(); // spec 14 (F18): SQLite em WAL (servidor e Electron)
    await (await import("./lib/fuso")).carregarFuso(); // spec 03: fuso da empresa em memória
    // T6: usuários de demonstração ativos numa instalação real (`usuariosDemoAtivos` vem de dev-3).
    try {
      const demo = await import("./lib/servicos/" + "demo"); // especificador montado: o módulo pode não existir ainda
      if ((await demo.usuariosDemoAtivos()) > 0)
        console.warn("Prumo: Há usuários de demonstração (@aurora.example) ativos. Desative-os antes de usar o sistema de verdade.");
    } catch (e) {
      console.error("Prumo: usuários de demonstração:", e);
    }
    await (await import("./lib/servicos/instalacao")).imprimirCodigoSePrecisar().catch((e) => console.error("Código de instalação:", e));
    if (process.env.AGENDA_DESLIGADA === "1") return;
    const { iniciarAgenda } = await import("./lib/agenda");
    iniciarAgenda();
  }
}
