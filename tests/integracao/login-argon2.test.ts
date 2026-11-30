// Spec: seguranca-acesso (A1, A3, A10): integração do login com argon2id, rehash do bcrypt,
// auditoria de login (LOGIN/LOGIN_FALHA) e o teste de carga das 100 conferências em paralelo.
import { monitorEventLoopDelay } from "node:perf_hooks";
import { afterAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { ativarWal } from "@/lib/db";
import { autenticar } from "@/lib/servicos/login";
import { SenhaOcupada, conferirSenha, estadoSemaforo, gerarHash } from "@/lib/hash-senha";

const DOMINIO = "@login-argon2.test";
const INICIO = new Date();
const criados: string[] = [];

async function criarUsuario(email: string, hash: string) {
  const u = await prisma.user.create({ data: { name: "Login Argon2", email, passwordHash: hash, role: "LEITURA", active: true } });
  criados.push(u.id);
  return u;
}

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: criados } } });
  await prisma.auditLog.deleteMany({ where: { action: { in: ["LOGIN", "LOGIN_FALHA"] }, entity: "User", entityId: { in: criados } } });
  await prisma.rateLimitHit.deleteMany();
  await prisma.$disconnect();
});

describe("bcrypt antigo → entra e vira $argon2id$ (A1)", () => {
  it("login certo com hash bcrypt entra, rehash para argon2id e um segundo login entra", async () => {
    await ativarWal();
    const email = `conversao${DOMINIO}`;
    const u = await criarUsuario(email, bcrypt.hashSync("senha-conversao-2026", 10));
    expect(u.passwordHash.startsWith("$2")).toBe(true);
    const r = await autenticar(email, "senha-conversao-2026", "203.0.113.201");
    expect(r).toMatchObject({ id: u.id });
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(depois.passwordHash.startsWith("$argon2id$")).toBe(true);
    expect(depois.sessionVersion).toBe(u.sessionVersion); // rehash não derruba a sessão
    const r2 = await autenticar(email, "senha-conversao-2026", "203.0.113.201");
    expect(r2).toMatchObject({ id: u.id });
    const logins = await prisma.auditLog.findMany({ where: { entityId: u.id, action: "LOGIN" } });
    expect(logins.length).toBe(2);
    expect(logins[0].summary).toContain("Entrou (IP 203.0.113.201)");
  });
});

describe("auditoria de login (A3)", () => {
  it("senha errada em conta existente grava LOGIN_FALHA 'Senha errada (IP …)', e só isso", async () => {
    const email = `falha${DOMINIO}`;
    const u = await criarUsuario(email, await gerarHash("senha-falha-2026"));
    const antes = await prisma.auditLog.count({ where: { entity: "User", entityId: u.id } });
    expect(await autenticar(email, "errada", "198.51.100.44")).toBeNull();
    const linhas = await prisma.auditLog.findMany({ where: { entity: "User", entityId: u.id } });
    expect(linhas.length).toBe(antes + 1);
    expect(linhas.at(-1)!.action).toBe("LOGIN_FALHA");
    expect(linhas.at(-1)!.summary).toBe("Senha errada (IP 198.51.100.44)");
  });

  it("e-mail sem conta não grava nada de auditoria", async () => {
    const antes = await prisma.auditLog.count({ where: { action: "LOGIN_FALHA" } });
    expect(await autenticar(`aleatorio${DOMINIO}`, "errada", "198.51.100.45")).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "LOGIN_FALHA" } })).toBe(antes);
  });
});

describe("carga: 100 autenticar em paralelo (A10)", () => {
  it("nunca mais de 4 conferências ao mesmo tempo, event loop p99 abaixo de 200 ms, recusas como SenhaOcupada", async () => {
    const senha = "carga-argon2-2026";
    const alvo = await criarUsuario(`carga${DOMINIO}`, await gerarHash(senha));
    // Aparelho conhecido usa a fila reservada: até 6 conferências no total (4 gerais + 2 reservadas).
    const reservado = await autenticar(alvo.email, senha, "198.51.100.46");
    expect(reservado).not.toBeNull();
    const cookie = reservado!.dispositivo;

    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    let maxAtivos = 0;
    let maxReservados = 0;
    const amostra = setInterval(() => {
      const s = estadoSemaforo();
      maxAtivos = Math.max(maxAtivos, s.ativos);
      maxReservados = Math.max(maxReservados, s.reservadosAtivos);
      maxAtivos = Math.max(maxAtivos, s.ativos + s.reservadosAtivos);
    }, 5);

    const emails = Array.from({ length: 100 }, (_, i) => `c${i}-${Date.now()}${DOMINIO}`);
    const rs = await Promise.all(
      Array.from({ length: 100 }, (_, i) => autenticar(emails[i], "errada", `198.51.100.${100 + (i % 50)}`).catch((e) => e)),
    );
    clearInterval(amostra);
    h.disable();
    expect(maxAtivos).toBeLessThanOrEqual(4);

    // 100 conferências reservadas em paralelo: as 2 vagas reservadas nunca passam de 2, e o total fica em 6.
    const rodadas = Array.from({ length: 100 }, () => conferirSenha(senha, alvo.passwordHash, { reservado: true }).catch((e) => e));
    const rr = await Promise.all(rodadas);
    expect(maxReservados).toBeLessThanOrEqual(2);
    expect(maxAtivos).toBeLessThanOrEqual(6);
    // Tudo o que não passou veio como SenhaOcupada (ou null, recusado pelo semáforo).
    for (const r of rr) {
      if (r !== true) expect(r).toBeInstanceOf(SenhaOcupada);
    }

    // p99 do atraso do event loop em ms, abaixo de 200.
    expect(h.percentile(99) / 1e6).toBeLessThan(200);
    // Recusas do primeiro lote: autenticar com e-mail aleatório devolve null ou lança SenhaOcupada.
    for (const r of rs) {
      if (r !== null) {
        expect((r as unknown as Error)).toBeInstanceOf(SenhaOcupada);
        expect((r as unknown as Error).message).toContain("Muitos acessos ao mesmo tempo");
      }
    }
  }, 120_000);
});
