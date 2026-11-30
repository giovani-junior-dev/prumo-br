// Spec configuracao-servidor (A9): o compose, o Caddyfile e o exemplo.env conferidos como texto,
// sem YAML nem Docker: os arquivos são lidos com readFileSync e o texto é verificado direto.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const compose = readFileSync(path.join(RAIZ, "docker-compose.yml"), "utf8");
const dockerfile = readFileSync(path.join(RAIZ, "Dockerfile"), "utf8");
const caddyfile = readFileSync(path.join(RAIZ, "docker", "Caddyfile"), "utf8");
const exemploEnv = readFileSync(path.join(RAIZ, "docker", "exemplo.env"), "utf8");

function servico(nome: string): string {
  const inicio = compose.indexOf(`  ${nome}:`);
  const proximo = /\n  [a-z]+:/.exec(compose.slice(inicio + 1));
  return proximo ? compose.slice(inicio, inicio + 1 + (proximo.index ?? 0)) : compose.slice(inicio);
}

describe("docker-compose.yml", () => {
  it("o serviço app recebe o .env inteiro", () => {
    const app = servico("app");
    expect(app).toContain("env_file:");
    expect(app).toMatch(/path:\s*\.env/);
    expect(app).toMatch(/required:\s*false/);
  });
  it("não força APP_URL com localhost", () => {
    expect(compose).not.toContain("APP_URL:-http://localhost");
    expect(servico("app")).not.toContain("APP_URL:");
  });
  it("a porta do app sai da variável PRUMO_PUBLICAR", () => {
    expect(servico("app")).toContain("${PRUMO_PUBLICAR:-3000}:3000");
  });
  it("o serviço demo também recebe o env_file", () => {
    expect(servico("demo")).toContain("env_file:");
  });
  it("o caddy fica no perfil https, com as portas e volumes da SPEC", () => {
    const caddy = servico("caddy");
    expect(caddy).toContain('profiles: ["https"]');
    expect(caddy).toContain("caddy:2.10");
    expect(caddy).toContain('"80:80"');
    expect(caddy).toContain('"443:443"');
    expect(caddy).toContain("caddy-dados:/data");
    expect(caddy).toContain("./docker/Caddyfile:/etc/caddy/Caddyfile:ro");
    expect(caddy).toContain("${DOMINIO:?Defina DOMINIO no .env}");
  });
});

describe("Dockerfile", () => {
  it("o runner usa node_modules de prod-deps e recebe o Prisma Client gerado no builder", () => {
    expect(dockerfile).toContain("npm ci --omit=dev");
    const posProdDeps = dockerfile.indexOf("COPY --from=prod-deps /app/node_modules ./node_modules");
    expect(posProdDeps).toBeGreaterThan(-1);
    const posPrisma = dockerfile.indexOf("COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma");
    expect(posPrisma).toBeGreaterThan(posProdDeps);
  });
  it("o runner cria storage/anexos, storage/chave e backups antes do USER prumo", () => {
    const posMkdir = dockerfile.indexOf("mkdir -p /app/storage/anexos /app/storage/chave /app/backups");
    expect(posMkdir).toBeGreaterThan(-1);
    const posUser = dockerfile.indexOf("USER prumo");
    expect(posUser).toBeGreaterThan(posMkdir);
  });
});

describe("docker/Caddyfile", () => {
  it("usa o DOMINIO, aponta para o app e manda HSTS", () => {
    expect(caddyfile).toContain("{$DOMINIO}");
    expect(caddyfile).toContain("reverse_proxy app:3000");
    expect(caddyfile).toContain('Strict-Transport-Security "max-age=31536000"');
  });
});

describe("docker/exemplo.env", () => {
  it("o exemplo.env documenta as 7 variáveis e tem o bloco HTTPS", () => {
    for (const v of ["SMTP_URL", "PROXY_CONFIAVEIS", "IMAP_URL", "COBRANCA_RETORNO_DIR", "WEBHOOK_PERMITIR_PRIVADO", "DOMINIO", "PRUMO_PUBLICAR"]) {
      expect(exemploEnv).toContain(v);
    }
    expect(exemploEnv).toContain("HTTPS com Caddy");
    expect(exemploEnv).toContain("PRUMO_PUBLICAR=127.0.0.1:3000");
    expect(exemploEnv).toContain("PROXY_CONFIAVEIS=1");
  });
});
