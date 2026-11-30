// Next 16: o arquivo `middleware` virou `proxy` (roda em Node). A guarda de login e de papel
// (`authorized` de src/auth.config.ts + destinoPorPapel) tem de continuar valendo igual.
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

const SEGREDO = "segredo-de-teste-do-proxy";
const COOKIE = "authjs.session-token";
const BASE = "http://localhost:3000";

// A conferência da sessão no banco (spec 14, R3) é simulada aqui: aceita, ou recusa tudo.
const banco = vi.hoisted(() => ({ aceita: true }));
vi.mock("@/lib/sessao", () => ({ conferirSessao: async (t: unknown) => (banco.aceita ? t : null) }));

type Proxy = (req: NextRequest, ctx: unknown) => Promise<Response | undefined>;
let proxy: Proxy;
let config: { matcher: string[] };

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const mod = await import("@/proxy");
  proxy = mod.proxy as unknown as Proxy;
  config = mod.config;
});

async function abrir(rota: string, role?: string) {
  // Sem host o Auth.js monta a URL com https e procura o cookie __Secure-; o navegador sempre manda.
  const headers = new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" });
  if (role) {
    const token = await encode({ token: { sub: "u1", uid: "u1", role, name: role }, secret: SEGREDO, salt: COOKIE });
    headers.set("cookie", `${COOKIE}=${token}`);
  }
  const res = await proxy(new NextRequest(new URL(rota, BASE), { headers }), {});
  const location = res?.headers.get("location");
  return { status: res?.status, destino: location ? new URL(location).pathname + new URL(location).search : null };
}

describe("proxy do Next 16", () => {
  it("existe só src/proxy.ts, sem o middleware antigo", () => {
    const src = path.resolve(__dirname, "..", "src");
    expect(fs.existsSync(path.join(src, "proxy.ts"))).toBe(true);
    expect(fs.existsSync(path.join(src, "middleware.ts"))).toBe(false);
  });

  it("mantém o matcher (fora da API do Auth.js e dos estáticos)", () => {
    expect(config.matcher).toEqual(["/((?!api/auth|_next/static|_next/image|favicon.ico|icon.svg).*)"]);
  });

  it("sem sessão, manda para o login", async () => {
    const r = await abrir("/contatos");
    expect(r.destino).toMatch(/^\/login\?callbackUrl=/);
  });

  it("rota pública abre sem sessão", async () => {
    expect((await abrir("/convite/abc")).destino).toBeNull();
  });

  it("logado no /login volta para o painel", async () => {
    expect((await abrir("/login", "ADMIN")).destino).toBe("/");
  });

  it("FINANCEIRO numa subrota de configurações volta com aviso (307)", async () => {
    const r = await abrir("/configuracoes/usuarios", "FINANCEIRO");
    expect(r.status).toBe(307);
    expect(r.destino).toBe("/configuracoes?aviso=so-administrador");
  });

  it("LEITURA numa tela de escrita volta para a lista com aviso (307)", async () => {
    const r = await abrir("/vendas/faturas/nova", "LEITURA");
    expect(r.status).toBe(307);
    expect(r.destino).toBe("/vendas/faturas?aviso=somente-leitura");
  });

  it("ADMIN abre configurações e FINANCEIRO abre tela de escrita", async () => {
    expect((await abrir("/configuracoes/usuarios", "ADMIN")).destino).toBeNull();
    expect((await abrir("/vendas/faturas/nova", "FINANCEIRO")).destino).toBeNull();
  });

  it("sessão que o banco recusa (R3) vale como sem sessão: vai para o login, e o /login abre", async () => {
    banco.aceita = false;
    try {
      expect((await abrir("/contatos", "ADMIN")).destino).toMatch(/^\/login\?callbackUrl=/);
      expect((await abrir("/login", "ADMIN")).destino).toBeNull();
    } finally {
      banco.aceita = true;
    }
  });
});
