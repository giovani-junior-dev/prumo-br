// Spec configuracao-servidor: destino de links abertos pela janela do Electron.
import { describe, expect, it } from "vitest";
// @ts-expect-error electron/links.cjs é CommonJS, sem declaração de tipos
import { destinoDoLink } from "../electron/links.cjs";

describe("destinoDoLink", () => {
  it("mesma origem abre na janela", () => {
    const base = "http://127.0.0.1:3000";
    expect(destinoDoLink("http://127.0.0.1:3000/configuracoes", base)).toBe("janela");
    expect(destinoDoLink("http://127.0.0.1:3000/", base)).toBe("janela");
  });
  it("https e mailto abrem no navegador", () => {
    expect(destinoDoLink("https://site", "http://127.0.0.1:3000")).toBe("fora");
    expect(destinoDoLink("mailto:alguem@exemplo.com", "http://127.0.0.1:3000")).toBe("fora");
  });
  it("arquivo local, javascript e http de outra origem são bloqueados", () => {
    expect(destinoDoLink("file:///c:/x", "http://127.0.0.1:3000")).toBe("bloqueado");
    expect(destinoDoLink("javascript:alert(1)", "http://127.0.0.1:3000")).toBe("bloqueado");
    expect(destinoDoLink("http://outro", "http://127.0.0.1:3000")).toBe("bloqueado");
  });
  it("URL inválida é bloqueada", () => {
    expect(destinoDoLink("não é url", "http://127.0.0.1:3000")).toBe("bloqueado");
  });
});
