// Spec 14, revisão F8: a janela de desktop passa APP_URL ao servidor que sobe (links de e-mail com o
// endereço local), sem passar por cima do APP_URL que o usuário configurou.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";

const { ambienteDoServidor } = createRequire(import.meta.url)("../electron/ambiente.cjs") as {
  ambienteDoServidor: (env: Record<string, string | undefined>, url: string, raiz: string) => Record<string, string | undefined>;
};

const URL_LOCAL = "http://127.0.0.1:51234";
const pastas: string[] = [];
const raizCom = (arquivos: Record<string, string>) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "prumo-electron-"));
  pastas.push(d);
  for (const [nome, texto] of Object.entries(arquivos)) fs.writeFileSync(path.join(d, nome), texto);
  return d;
};
afterEach(() => pastas.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe("F8 APP_URL do servidor do Electron", () => {
  it("sem APP_URL configurado, o servidor recebe o endereço local", () => {
    const env = ambienteDoServidor({ PATH: "x" }, URL_LOCAL, raizCom({ ".env": 'AUTH_SECRET="abc"\n# APP_URL="https://comentado"\n' }));
    expect(env).toMatchObject({ PATH: "x", APP_URL: URL_LOCAL });
  });

  it("APP_URL do ambiente, do .env.local ou do .env continua valendo", () => {
    expect(ambienteDoServidor({ APP_URL: "https://ambiente" }, URL_LOCAL, raizCom({})).APP_URL).toBe("https://ambiente");
    expect(ambienteDoServidor({}, URL_LOCAL, raizCom({ ".env": 'APP_URL="https://do-env"\n' })).APP_URL).toBeUndefined();
    expect(ambienteDoServidor({}, URL_LOCAL, raizCom({ ".env.local": "APP_URL=https://do-local\n" })).APP_URL).toBeUndefined();
  });
});
