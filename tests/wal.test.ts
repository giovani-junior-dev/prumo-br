// Spec 14, revisão F18: o SQLite entra em WAL na inicialização do servidor (e do Electron, que sobe o
// mesmo servidor) e da agenda pela linha de comando.
import { afterEach, describe, expect, it, vi } from "vitest";

const chamadas = vi.hoisted(() => ({ wal: 0 }));
vi.mock("@/lib/servicos/cifragem", () => ({ conferirChave: async () => {}, migrarCifragem: async () => {} }));
vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  ativarWal: async () => {
    chamadas.wal++;
    return "wal";
  },
}));

afterEach(() => {
  chamadas.wal = 0;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("F18 WAL na inicialização", () => {
  it("o register() do servidor ativa o WAL", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "q8VwUo3xL0m2Z7d1Rk4sYp9tHc6bNf5aJeG2iT0uXy8=");
    vi.stubEnv("AGENDA_DESLIGADA", "1");
    vi.stubEnv("PROXY_CONFIAVEIS", "1");
    vi.resetModules();
    await (await import("@/instrumentation")).register();
    expect(chamadas.wal).toBe(1);
  }, 60_000);

  it("a agenda pela linha de comando (npm run agenda) ativa o WAL", async () => {
    vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.resetModules();
    await (await import("@/lib/agenda/cli")).executarAgenda([]);
    expect(chamadas.wal).toBe(1);
  }, 60_000); // importa a agenda inteira: na suíte cheia passa dos 5 s padrão
});

describe("F19 agenda de linha de comando por rotina", () => {
  it("npm run agenda -- usuarios:redefinicoes roda só essa rotina (cron por minuto); sem chave, todas; chave desconhecida é erro", async () => {
    const { escolherRotinas } = await import("@/lib/agenda/cli");
    expect(escolherRotinas(["usuarios:redefinicoes"])?.map((r) => r.chave)).toEqual(["usuarios:redefinicoes"]);
    expect(escolherRotinas([])).toBeUndefined();
    expect(() => escolherRotinas(["nao:existe"])).toThrow(/nao:existe/);
  }, 60_000);

  it("o README manda o cron por minuto para usuarios:redefinicoes com AGENDA_DESLIGADA=1", async () => {
    const readme = (await import("node:fs")).readFileSync((await import("node:path")).resolve(__dirname, "..", "README.md"), "utf8");
    expect(readme).toContain("* * * * * cd /caminho/do/prumo && npm run agenda -- usuarios:redefinicoes");
  });
});
