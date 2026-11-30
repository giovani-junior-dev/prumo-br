// Spec 14, revisão F9: cookie de dispositivo (OWASP, "Slow Down Online Guessing with Device Cookies").
import { describe, expect, it } from "vitest";
import { cookieDe, emitirDispositivo, lerDispositivo, VALIDADE_DISPOSITIVO_MS } from "@/lib/dispositivo";

const S = "segredo-de-teste-com-mais-de-32-caracteres";
const AGORA = new Date(Date.UTC(2026, 10, 16, 12));

describe("F9 cookie de dispositivo", () => {
  it("vale para o e-mail que entrou (sem diferença de caixa e espaços) e devolve o nonce", () => {
    const c = emitirDispositivo("Admin@Aurora.example ", 0, AGORA, S);
    const nonce = lerDispositivo(c, "admin@aurora.example", 0, AGORA, S);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{22,}$/);
    expect(lerDispositivo(c, " ADMIN@aurora.example", 0, AGORA, S)).toBe(nonce);
    expect(emitirDispositivo("admin@aurora.example", 0, AGORA, S)).not.toBe(c); // nonce novo a cada login
  });

  it("recusa outro e-mail, outro segredo, cookie vencido (90 dias), adulterado ou malformado", () => {
    const c = emitirDispositivo("admin@aurora.example", 0, AGORA, S);
    expect(lerDispositivo(c, "leitura@aurora.example", 0, AGORA, S)).toBeNull();
    expect(lerDispositivo(c, "admin@aurora.example", 0, AGORA, `${S}-outro`)).toBeNull();
    expect(lerDispositivo(c, "admin@aurora.example", 0, new Date(AGORA.getTime() + VALIDADE_DISPOSITIVO_MS), S)).toBeNull();
    expect(lerDispositivo(c, "admin@aurora.example", 0, new Date(AGORA.getTime() + VALIDADE_DISPOSITIVO_MS - 1), S)).not.toBeNull();
    const partes = c.split(".");
    partes[3] = String(Number(partes[3]) + 365 * 24 * 60 * 60_000); // estica a validade sem assinar de novo
    expect(lerDispositivo(partes.join("."), "admin@aurora.example", 0, AGORA, S)).toBeNull();
    for (const ruim of [undefined, null, "", "abc", "v1.a.b.c", `${c}x`]) expect(lerDispositivo(ruim, "admin@aurora.example", 0, AGORA, S)).toBeNull();
  });

  it("revisão F15: a versão da sessão entra na assinatura; subiu a versão (senha, papel, acesso), o cookie antigo não vale", () => {
    const c = emitirDispositivo("admin@aurora.example", 3, AGORA, S);
    expect(lerDispositivo(c, "admin@aurora.example", 3, AGORA, S)).not.toBeNull();
    expect(lerDispositivo(c, "admin@aurora.example", 4, AGORA, S)).toBeNull();
  });

  it("lê o cookie do cabeçalho Cookie", () => {
    expect(cookieDe("a=1; prumo.dispositivo=v1.xyz; b=2")).toBe("v1.xyz");
    expect(cookieDe("a=1")).toBeUndefined();
    expect(cookieDe(null)).toBeUndefined();
  });
});
