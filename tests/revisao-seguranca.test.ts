// Spec 14, frente A (segurança): testes puros das correções da revisão do PR #3.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { toCsv } from "@/lib/exportar";
import { enderecoBase, ipDe } from "@/lib/endereco";
import { conferirSegredo } from "@/auth.config";
import { atrasoLogin } from "@/lib/servicos/login";
import { ipPrivado, validarUrlWebhook } from "@/lib/rede";
import { enviarNoIp } from "@/lib/webhooks";

vi.mock("@/lib/servicos/cifragem", () => ({ conferirChave: async () => {}, migrarCifragem: async () => {} }));

/** Todos os .ts/.tsx de src, para as conferências de código. */
function arquivosDe(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? arquivosDe(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}
const SRC = path.resolve(__dirname, "..", "src");

describe("R2 AUTH_SECRET em produção", () => {
  const RAIZ = path.resolve(__dirname, "..");
  const exemplo = /^AUTH_SECRET="?([^"\r\n]*)"?/m.exec(fs.readFileSync(path.join(RAIZ, ".env.example"), "utf8"))?.[1] ?? "";
  const ANTIGO = "troque-este-segredo-em-producao-3f9a1c7e2b8d4f60"; // valor do .env.example até a spec 13
  const BOM = "q8VwUo3xL0m2Z7d1Rk4sYp9tHc6bNf5aJeG2iT0uXy8=";
  const prod = (AUTH_SECRET?: string) => ({ NODE_ENV: "production", AUTH_SECRET });

  it("recusa segredo ausente, com menos de 32 caracteres, com pouca variedade ou igual ao do .env.example (atual ou antigo)", () => {
    for (const s of [undefined, "", "a".repeat(31), exemplo, ANTIGO, "aaaaaaaaaaaaaaaaaaaaaaaaaaaa1111"]) expect(() => conferirSegredo(prod(s)), String(s)).toThrow(/AUTH_SECRET/);
  });

  it("aceita segredo gerado; fora de produção e durante o next build não confere", () => {
    expect(() => conferirSegredo(prod(BOM))).not.toThrow();
    expect(() => conferirSegredo({ NODE_ENV: "development" })).not.toThrow();
    expect(() => conferirSegredo({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" })).not.toThrow();
  });

  it("o .env.example traz um marcador óbvio e o README manda gerar o segredo", () => {
    expect(exemplo).toMatch(/^troque-por-/);
    const readme = fs.readFileSync(path.join(RAIZ, "README.md"), "utf8");
    expect(readme).toContain("npx auth secret");
    expect(readme).toContain("openssl rand -base64 32");
  });

  it("a inicialização do Auth falha em produção com o segredo do exemplo", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", exemplo);
    vi.resetModules();
    try {
      await expect(import("@/auth.config")).rejects.toThrow(/AUTH_SECRET/);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("R2 o processo do servidor encerra, em vez de ficar respondendo 500", () => {
  it("register() da instrumentação em produção com o segredo do exemplo sai com código 1", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "troque-por-um-segredo-de-32-bytes");
    vi.stubEnv("AGENDA_DESLIGADA", "1");
    vi.resetModules();
    const sair = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { register } = await import("@/instrumentation");
      await register().catch(() => undefined);
      expect(sair).toHaveBeenCalledWith(1);
      expect(erro.mock.calls.flat().join(" ")).toMatch(/AUTH_SECRET/);
    } finally {
      sair.mockRestore();
      erro.mockRestore();
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("revisão F3/F10: aviso na inicialização em produção sem PROXY_CONFIAVEIS", () => {
  const avisos = async (proxy?: string) => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "q8VwUo3xL0m2Z7d1Rk4sYp9tHc6bNf5aJeG2iT0uXy8=");
    vi.stubEnv("AGENDA_DESLIGADA", "1");
    vi.stubEnv("PROXY_CONFIAVEIS", proxy ?? "");
    vi.resetModules();
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await (await import("@/instrumentation")).register();
      return aviso.mock.calls.flat().join(" ");
    } finally {
      aviso.mockRestore();
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  };

  it("sem a variável, avisa (sem teto geral, revisão F10); com ela, não avisa", async () => {
    const aviso = await avisos();
    expect(aviso).toMatch(/PROXY_CONFIAVEIS não definido/);
    expect(aviso).not.toMatch(/teto geral/);
    expect(await avisos("1")).not.toMatch(/PROXY_CONFIAVEIS/);
  });
});

describe("R1 endereço dos links de e-mail", () => {
  it("APP_URL vem primeiro; depois AUTH_URL (sem o /api/auth do Auth.js)", async () => {
    expect(await enderecoBase({ NODE_ENV: "production", APP_URL: "https://prumo.exemplo.com.br/", AUTH_URL: "https://outro.exemplo.com.br" })).toBe("https://prumo.exemplo.com.br");
    expect(await enderecoBase({ NODE_ENV: "production", AUTH_URL: "https://auth.exemplo.com.br/" })).toBe("https://auth.exemplo.com.br");
    expect(await enderecoBase({ NODE_ENV: "production", AUTH_URL: "https://auth.exemplo.com.br/api/auth" })).toBe("https://auth.exemplo.com.br");
  });

  it("em produção, sem APP_URL nem AUTH_URL, recusa com erro claro", async () => {
    await expect((async () => enderecoBase({ NODE_ENV: "production" }))()).rejects.toThrow(/configure APP_URL/i);
  });

  it("fora de produção, sem as variáveis, é o localhost na PORT (padrão 3000)", async () => {
    expect(await enderecoBase({ NODE_ENV: "development", PORT: "3031" })).toBe("http://localhost:3031");
    expect(await enderecoBase({ NODE_ENV: "test" })).toBe("http://localhost:3000");
  });

  it("nenhum arquivo de src lê Host ou X-Forwarded-Host/Proto para montar endereço", () => {
    const achados = arquivosDe(SRC).filter((f) => /x-forwarded-(host|proto)|\.get\(["']host["']\)/i.test(fs.readFileSync(f, "utf8")));
    expect(achados.map((f) => path.relative(SRC, f))).toEqual([]);
  }, 30_000); // lê todo o src: com a máquina ocupada, passa dos 5 s padrão
});

const celulas = (csv: string) => csv.replace(/^﻿/, "").split("\r\n")[1].split(";");

describe("R8 CSV sem fórmula", () => {
  it("célula de texto que começa com = + - @, tab ou CR sai com o prefixo '", () => {
    const csv = toCsv(["a", "b", "c", "d", "e", "f"], [["=HYPERLINK(\"http://x\")", "+cmd", "-2+3", "@SUM(A1)", "\tx", "\rx"]]);
    expect(celulas(csv)).toEqual(['"\'=HYPERLINK(""http://x"")"', "'+cmd", "'-2+3", "'@SUM(A1)", "'\tx", '"\'\rx"']);
  });

  it("revisão F7: brancos antes do sinal, sinais de largura total e | também são neutralizados", () => {
    const csv = toCsv(["a", "b", "c", "d", "e", "f", "g"], [[" =1+1", "  @SUM(A1)", "\n=1+1", "＝1+1", "＋cmd", "－2", "|calc"]]);
    expect(celulas(csv)).toEqual(["' =1+1", "'  @SUM(A1)", "\"'\n=1+1\"", "'＝1+1", "'＋cmd", "'－2", "'|calc"]);
    expect(celulas(toCsv(["a", "b"], [["＠x", "texto | com barra"]]))).toEqual(["'＠x", "texto | com barra"]);
  });

  it("número negativo continua número (tipo number e texto só com dígitos)", () => {
    expect(celulas(toCsv(["a", "b", "c", "d"], [[-15_050, "-5", "-1.234,56", "texto comum"]]))).toEqual(["-150,50", "-5", "-1.234,56", "texto comum"]);
  });
});

describe("R4 IP dos limites", () => {
  const h = (xff: string) => new Headers({ "x-forwarded-for": xff, "x-real-ip": "192.0.2.200" });

  it("sem PROXY_CONFIAVEIS, X-Forwarded-For e X-Real-IP são ignorados", () => {
    expect(ipDe(h("203.0.113.5"), {})).toBe("desconhecido");
    expect(ipDe(h("203.0.113.5"), { PROXY_CONFIAVEIS: "0" })).toBe("desconhecido");
    expect(ipDe(h("203.0.113.5"), { PROXY_CONFIAVEIS: "abc" })).toBe("desconhecido");
  });

  it("com PROXY_CONFIAVEIS=n, vale o n-ésimo valor a partir da direita (o que o proxy confiável viu)", () => {
    expect(ipDe(h("1.2.3.4, 203.0.113.9"), { PROXY_CONFIAVEIS: "1" })).toBe("203.0.113.9");
    expect(ipDe(h("1.2.3.4, 198.51.100.1, 10.0.0.2"), { PROXY_CONFIAVEIS: "2" })).toBe("198.51.100.1");
    expect(ipDe(h("198.51.100.1"), { PROXY_CONFIAVEIS: "2" })).toBe("198.51.100.1");
    expect(ipDe(new Headers(), { PROXY_CONFIAVEIS: "1" })).toBe("desconhecido");
  });

  it("revisão F16: valor que não é IP (texto grande, lixo) não vira chave de limite", () => {
    expect(ipDe(h(`1.2.3.4, ${"x".repeat(5_000)}`), { PROXY_CONFIAVEIS: "1" })).toBe("desconhecido");
    expect(ipDe(h("1.2.3.4, não-é-ip"), { PROXY_CONFIAVEIS: "1" })).toBe("desconhecido");
    expect(ipDe(h("1.2.3.4, 2001:db8::7"), { PROXY_CONFIAVEIS: "1" })).toBe("2001:db8::7");
  });
});

describe("R6 atraso progressivo do login", () => {
  it("sem atraso até 2 falhas; depois dobra a partir de 1 s, até 30 s", () => {
    expect(Array.from({ length: 10 }, (_, i) => atrasoLogin(i))).toEqual([0, 0, 0, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    expect(atrasoLogin(500)).toBe(30_000);
  });
});

describe("R5 webhook: faixas especiais e conexão no IP validado", () => {
  it("bloqueia CGNAT, benchmark, documentação, multicast, reservado e IPv6 mapeado ou com IPv4 embutido", () => {
    for (const ip of [
      "100.64.0.1", "100.127.255.254", "198.18.0.1", "198.19.255.255", "192.0.0.8", "192.0.2.10", "198.51.100.1", "203.0.113.1",
      "224.0.0.1", "239.255.255.250", "240.0.0.1", "255.255.255.255",
      "::ffff:100.64.0.1", "0:0:0:0:0:ffff:7f00:1", "::ffff:0:7f00:1", "::127.0.0.1", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:a00:1::1",
      "2001::1", "2001:db8::1", "fec0::1", "ff02::1", "100::1",
    ])
      expect(ipPrivado(ip), ip).toBe(true);
  });

  it("IP público continua público, inclusive IPv4 público dentro de IPv6", () => {
    for (const ip of ["100.63.255.255", "100.128.0.1", "198.17.255.255", "198.20.0.1", "8.8.8.8", "93.184.216.34", "2001:4860:4860::8888", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"])
      expect(ipPrivado(ip), ip).toBe(false);
  });

  it("revisão F6: host com ponto final (localhost.) é recusado no cadastro como o sem ponto", () => {
    for (const url of ["https://localhost./x", "https://api.localhost./x", "https://LOCALHOST../x", "https://127.0.0.1./x"]) expect(validarUrlWebhook(url, false), url).toMatch(/rede interna/);
    expect(validarUrlWebhook("https://erp.exemplo.com./x", false)).toBeNull();
  });

  it("conecta no IP dado, sem resolver o host de novo, e não segue redirecionamento", async () => {
    const pedidos: { url?: string; host?: string }[] = [];
    const srv = http.createServer((req, res) => {
      pedidos.push({ url: req.url, host: req.headers.host });
      req.resume();
      res.writeHead(req.url === "/gancho" ? 302 : 200, { Location: "/outro" }).end();
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const porta = (srv.address() as AddressInfo).port;
    try {
      // .invalid nunca resolve no DNS: a resposta só chega se a conexão for direto no IP dado.
      const r = await enviarNoIp(`http://gancho.invalid:${porta}/gancho`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }, "127.0.0.1");
      expect(r.status).toBe(302);
      expect(pedidos).toEqual([{ url: "/gancho", host: `gancho.invalid:${porta}` }]);
    } finally {
      srv.close();
    }
  });
});
