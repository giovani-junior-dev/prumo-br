// Ambiente do servidor Next que a janela de desktop sobe (spec 14, F8): sem APP_URL configurado, os
// links de e-mail (convite, redefinição de senha, link da fatura) saem com o endereço local da janela.
const fs = require("node:fs");
const path = require("node:path");

/** APP_URL já configurado no .env ou no .env.local (o Next lê esses arquivos ao subir). */
function appUrlNosArquivos(raiz) {
  return [".env.local", ".env"].some((nome) => {
    const arquivo = path.join(raiz, nome);
    return fs.existsSync(arquivo) && /^\s*APP_URL\s*=/m.test(fs.readFileSync(arquivo, "utf8"));
  });
}

/** Variáveis para o `next start` do Electron: as do processo, PRUMO_DESKTOP=1 e, se ninguém configurou, APP_URL = url. */
function ambienteDoServidor(env, url, raiz) {
  const base = { ...env, PRUMO_DESKTOP: "1" };
  if (env.APP_URL || appUrlNosArquivos(raiz)) return base;
  return { ...base, APP_URL: url };
}

module.exports = { ambienteDoServidor };
