import { describe, expect, it } from "vitest";
import { passosPendentes } from "@/lib/servicos/proximos-passos";

describe("passosPendentes", () => {
  it("nada pendente: lista vazia", () => {
    expect(passosPendentes({ envioLigado: true, enderecoAviso: false })).toEqual([]);
  });

  it("endereço sem confirmar: entra o passo do endereço", () => {
    expect(passosPendentes({ envioLigado: true, enderecoAviso: true })).toEqual([
      { titulo: "Endereço do sistema", descricao: "Confirme o endereço usado nos links de e-mail", href: "/configuracoes/servidor" },
    ]);
  });

  it("envio desligado: entra o passo do servidor de envio", () => {
    expect(passosPendentes({ envioLigado: false, enderecoAviso: false })).toEqual([
      { titulo: "Servidor de envio", descricao: "Configure o envio de e-mail", href: "/configuracoes/email" },
    ]);
  });

  it("os dois pendentes: endereço primeiro, depois o envio", () => {
    expect(passosPendentes({ envioLigado: false, enderecoAviso: true })).toEqual([
      { titulo: "Endereço do sistema", descricao: "Confirme o endereço usado nos links de e-mail", href: "/configuracoes/servidor" },
      { titulo: "Servidor de envio", descricao: "Configure o envio de e-mail", href: "/configuracoes/email" },
    ]);
  });
});
