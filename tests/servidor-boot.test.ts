// Spec configuracao-servidor: boot seguro (senha de exemplo) e guarda de host no modo desktop.
import { describe, expect, it } from "vitest";
import { hostDesktopPermitido, senhaDeExemplo } from "@/lib/servidor-boot";

describe("senhaDeExemplo", () => {
  it("recusa a senha de exemplo em produção", () => {
    expect(senhaDeExemplo({ NODE_ENV: "production", DATABASE_URL: "postgresql://prumo:troque-@db:5432/prumo" })).toBe(true);
  });
  it("não recusa em desenvolvimento", () => {
    expect(senhaDeExemplo({ NODE_ENV: "development", DATABASE_URL: "postgresql://prumo:troque-@db:5432/prumo" })).toBe(false);
  });
  it("não recusa com senha trocada", () => {
    expect(senhaDeExemplo({ NODE_ENV: "production", DATABASE_URL: "postgresql://prumo:senha-forte@db:5432/prumo" })).toBe(false);
  });
  it("não recusa sem DATABASE_URL", () => {
    expect(senhaDeExemplo({ NODE_ENV: "production" })).toBe(false);
  });
});

describe("hostDesktopPermitido", () => {
  it("aceita localhost, com ou sem porta", () => {
    expect(hostDesktopPermitido("localhost")).toBe(true);
    expect(hostDesktopPermitido("localhost:3000")).toBe(true);
  });
  it("aceita 127.0.0.1 e [::1], com ou sem porta", () => {
    expect(hostDesktopPermitido("127.0.0.1")).toBe(true);
    expect(hostDesktopPermitido("127.0.0.1:3000")).toBe(true);
    expect(hostDesktopPermitido("[::1]")).toBe(true);
    expect(hostDesktopPermitido("[::1]:3000")).toBe(true);
  });
  it("recusa host estranho e vazio", () => {
    expect(hostDesktopPermitido("evil.com")).toBe(false);
    expect(hostDesktopPermitido("localhost.evil.com")).toBe(false);
    expect(hostDesktopPermitido(null)).toBe(false);
  });
});
