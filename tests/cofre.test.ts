// Cofre dos dados (spec seguranca-dados): cifragem AES-256-GCM, índice cego, mascarar e chave.
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CAMPOS_CIFRADOS,
  ChaveErrada,
  chaveDerivada,
  chaveDados,
  cifrado,
  cifrar,
  decifrar,
  digitosDeDocumento,
  indiceCego,
  mascarar,
} from "@/lib/cofre";

describe("cifrar/decifrar", () => {
  it("cifra e volta igual na ida e volta", () => {
    const c = cifrar("123.456.789-09");
    expect(c).toMatch(/^v1:[A-Za-z0-9_-]{38,}$/);
    expect(cifrado(c)).toBe(true);
    expect(decifrar(c)).toBe("123.456.789-09");
    expect(cifrado("123.456.789-09")).toBe(false);
  });

  it("valor digitado com prefixo v1: é cifrado e volta exato (B4)", () => {
    const digitado = "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const c = cifrar(digitado);
    expect(c).not.toBe(digitado);
    expect(c).toMatch(/^v1:[A-Za-z0-9_-]+$/);
    expect(cifrado(c)).toBe(true);
    expect(decifrar(c)).toBe(digitado);
    expect(cifrado("123.456.789-09")).toBe(false);
  });

  it("texto em claro que começa com v1: sem formato de cifra também é cifrado", () => {
    const c = cifrar("v1:anotacao do usuario");
    expect(cifrado(c)).toBe(true);
    expect(decifrar(c)).toBe("v1:anotacao do usuario");
  });

  it("vazio fica vazio e cifra ida-e-volta com texto já cifrado (B4)", () => {
    expect(cifrar("")).toBe("");
    const c = cifrar("segredo");
    expect(decifrar(cifrar(c))).toBe(c); // cifra de novo cifra o valor: decifrar volta ao cifrado
    expect(decifrar("")).toBe("");
    expect(decifrar("texto em claro")).toBe("texto em claro");
  });

  it("cifra duas vezes dá valores diferentes (iv aleatório) e os dois abrem", () => {
    const a = cifrar("x");
    const b = cifrar("x");
    expect(a).not.toBe(b);
    expect(decifrar(a)).toBe("x");
    expect(decifrar(b)).toBe("x");
  });

  it("dado trocado ou chave errada: ChaveErrada", () => {
    const c = cifrar("valor");
    const bruto = Buffer.from(c.slice(3), "base64url");
    bruto[bruto.length - 1] ^= 0xff;
    const estrago = "v1:" + bruto.toString("base64url");
    expect(() => decifrar(estrago)).toThrow(ChaveErrada);
    // valor cifrado com outra chave (32 bytes diferentes)
    const outra = randomBytes(32);
    const iv = bruto.subarray(0, 12);
    const e = createCipheriv("aes-256-gcm", outra, iv);
    const dados = Buffer.concat([e.update("valor", "utf8"), e.final()]);
    const deOutraChave = "v1:" + Buffer.concat([iv, e.getAuthTag(), dados]).toString("base64url");
    expect(() => decifrar(deOutraChave)).toThrow(ChaveErrada);
    expect(() => decifrar(deOutraChave)).toThrow(/PRUMO_CHAVE_DADOS/);
  });
});

describe("chave e derivação", () => {
  it("chaveDados vem de PRUMO_CHAVE_DADOS com 32 bytes", () => {
    expect(chaveDados().length).toBe(32);
  });

  it("chaveDerivada dá 32 bytes distintos por rótulo", () => {
    const a = chaveDerivada("indice-cego");
    const b = chaveDerivada("backup");
    expect(a.length).toBe(32);
    expect(b.length).toBe(32);
    expect(a.equals(b)).toBe(false);
  });
});

describe("índice cego", () => {
  it("só dos dígitos, determinístico e distinto entre valores", () => {
    const com = indiceCego("123.456.789-09");
    const sem = indiceCego("12345678909");
    expect(com).toBe(sem);
    expect(com).toMatch(/^[0-9a-f]{64}$/);
    expect(indiceCego("987.654.321-00")).not.toBe(com);
    const manual = createHmac("sha256", chaveDerivada("indice-cego")).update("12345678909").digest("hex");
    expect(com).toBe(manual);
  });

  it("vazio fica vazio", () => {
    expect(indiceCego("")).toBe("");
  });
});

describe("digitosDeDocumento", () => {
  it("aceita CPF/CNPJ com pontuação, recusa parcial e texto", () => {
    expect(digitosDeDocumento("123.456.789-09")).toBe("12345678909");
    expect(digitosDeDocumento("12.345.678/0001-09")).toBe("12345678000109");
    expect(digitosDeDocumento("12345678909")).toBe("12345678909");
    expect(digitosDeDocumento("123.456")).toBe(null); // parcial não busca
    expect(digitosDeDocumento("joão")).toBe(null);
    expect(digitosDeDocumento("")).toBe(null);
  });
});

describe("mascarar", () => {
  it("vazio, curto e normal", () => {
    expect(mascarar("")).toBe("");
    expect(mascarar("ab")).toBe("••••");
    expect(mascarar("abcd")).toBe("••••");
    expect(mascarar("12345678909")).toBe("••••" + "8909");
  });
});

describe("mapa de campos", () => {
  it("tem os modelos e campos da SPEC", () => {
    expect(Object.keys(CAMPOS_CIFRADOS)).toEqual([
      "Contact",
      "BankAccount",
      "ContaCobranca",
      "Webhook",
      "DocumentShare",
      "ConfigServidor",
      "ConfigCobranca",
      "ConfigNota",
    ]);
    expect(CAMPOS_CIFRADOS.Contact).toContain("document");
    expect(CAMPOS_CIFRADOS.DocumentShare).toEqual(["token"]);
    expect(CAMPOS_CIFRADOS.ConfigCobranca).toEqual(["chave"]);
    expect(CAMPOS_CIFRADOS.ConfigNota).toEqual(["chave"]);
  });
});
