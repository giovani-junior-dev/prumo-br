// Spec 13, frente A (Z2): boleto no padrão FEBRABAN: DVs, fator de vencimento, código de barras,
// linha digitável, nosso número e campo livre dos bancos, barras do Intercalado 2 de 5.
import { describe, expect, it } from "vitest";
import {
  barrasI25,
  campoLivre,
  codigoDaLinha,
  codigoDeBarras,
  dacItau,
  dvCaixa,
  dvNossoNumeroBradesco,
  dvNossoNumeroSantander,
  faltasCobranca,
  fatorVencimento,
  formatarLinha,
  identificacaoBeneficiario,
  linhaDigitavel,
  modulo10,
  modulo11Barras,
  montarBoleto,
  nossoNumero,
} from "@/lib/contabil/boleto";

const dia = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d, 12));
// Exemplo publicado do Banco do Brasil (R$ 1,00, fator 3737): código de barras e linha digitável.
const CODIGO_BB = "00193373700000001000500940144816060680935031";
const LINHA_BB = "00190500954014481606906809350314337370000000100";

describe("Z2: dígitos verificadores (FEBRABAN)", () => {
  it("módulo 10 dos campos da linha digitável", () => {
    expect(modulo10("001905009")).toBe(5);
    expect(modulo10("4014481606")).toBe(9);
    expect(modulo10("0680935031")).toBe(4);
    expect(modulo10("0")).toBe(0);
  });

  it("módulo 11 do código de barras: pesos 2 a 9; 0, 10 e 11 viram 1", () => {
    expect(modulo11Barras(CODIGO_BB.slice(0, 4) + CODIGO_BB.slice(5))).toBe(3);
    // soma 0 → resto 0 → 11 − 0 = 11 → 1
    expect(modulo11Barras("0".repeat(43))).toBe(1);
  });

  it("DV do nosso número do Bradesco (exemplo do manual: carteira 19, 00000000002 → 8; resto 1 → P)", () => {
    expect(dvNossoNumeroBradesco("19", "00000000002")).toBe("8");
    expect(dvNossoNumeroBradesco("17", "00000000042")).toBe("P");
  });

  it("DAC do Itaú (exemplo do manual: agência 0057, conta 12345, carteira 110, nosso número 12345678 → 8)", () => {
    expect(dacItau("0057", "12345", "110", "12345678")).toBe("8");
    // Manual CNAB 240 de cobrança do Itaú (jan/2017), nota 27: "198/98712345-1".
    expect(dacItau("0057", "72192", "198", "98712345")).toBe("1");
  });

  it("DV do Santander e da Caixa seguem as regras de resto", () => {
    expect(dvNossoNumeroSantander("000000000042")).toBe("6");
    expect(dvCaixa("123456")).toBe("0");
  });
});

describe("Z2: fator de vencimento", () => {
  it("dias desde 07/10/1997; 03/07/2000 é 1000", () => {
    expect(fatorVencimento(dia(2000, 7, 3))).toBe("1000");
    expect(fatorVencimento(dia(2007, 12, 31))).toBe("3737");
  });

  it("depois de 21/02/2025 (9999) recomeça em 1000", () => {
    expect(fatorVencimento(dia(2025, 2, 21))).toBe("9999");
    expect(fatorVencimento(dia(2025, 2, 22))).toBe("1000");
    expect(fatorVencimento(dia(2026, 12, 10))).toBe("1656");
  });
});

describe("Z2: código de barras e linha digitável", () => {
  it("monta o código de 44 dígitos do exemplo do Banco do Brasil", () => {
    expect(codigoDeBarras("001", dia(2007, 12, 31), 100, "0500940144816060680935031")).toBe(CODIGO_BB);
  });

  it("linha digitável de 47 dígitos com os três DVs módulo 10, e a volta para o código", () => {
    expect(linhaDigitavel(CODIGO_BB)).toBe(LINHA_BB);
    expect(formatarLinha(LINHA_BB)).toBe("00190.50095 40144.816069 06809.350314 3 37370000000100");
    expect(codigoDaLinha(LINHA_BB)).toBe(CODIGO_BB);
  });

  it("linha digitável com um algarismo trocado é recusada", () => {
    expect(() => codigoDaLinha(LINHA_BB.slice(0, 3) + "8" + LINHA_BB.slice(4))).toThrow("dígito verificador");
  });

  it("valor zero, negativo ou acima de 10 dígitos é recusado", () => {
    expect(() => codigoDeBarras("341", dia(2026, 12, 10), 0, "0".repeat(25))).toThrow("maior que zero");
    expect(() => codigoDeBarras("341", dia(2026, 12, 10), 10_000_000_000, "0".repeat(25))).toThrow("máximo");
  });
});

describe("Z2: nosso número e campo livre por banco", () => {
  const venc = dia(2026, 12, 10);
  it("Itaú: carteira, nosso número, DAC, agência, conta, DAC da conta e 000", () => {
    const d = { banco: "341", agencia: "0001", conta: "12345-6", carteira: "109", convenio: "" };
    expect(nossoNumero(d, 1)).toEqual({ numero: "00000001", impresso: "109/00000001-4", arquivo: "000000014" });
    expect(campoLivre(d, 1)).toBe("1090000000140001123454000");
    const b = montarBoleto(d, 1, venc, 150_000);
    expect(b.codigoBarras).toBe("34191165600001500001090000000140001123454000");
    expect(formatarLinha(b.linhaDigitavel)).toBe("34191.09008 00000.140004 11234.540000 1 16560000150000");
    expect(b.bancoComDv).toBe("341-7");
  });

  it("Bradesco: agência, carteira, nosso número, conta e zero", () => {
    const d = { banco: "237", agencia: "1234-5", conta: "98765-4", carteira: "09", convenio: "" };
    expect(campoLivre(d, 42)).toBe("1234090000000004200987650");
    // 0900000000042: 2×2 + 4×3 + 9×7 = 79; 79 mod 11 = 2 → 9
    expect(nossoNumero(d, 42).impresso).toBe("09/00000000042-9");
  });

  it("Banco do Brasil (convênio de 7): seis zeros, convênio, sequencial e carteira", () => {
    const d = { banco: "001", agencia: "1234-5", conta: "98765-4", carteira: "17", convenio: "1234567" };
    expect(campoLivre(d, 42)).toBe("0000001234567000000004217");
    expect(identificacaoBeneficiario(d).agenciaCodigo).toBe("1234-5/98765-4");
  });

  it("Santander: 9, beneficiário, nosso número com DV, IOF e carteira", () => {
    const d = { banco: "033", agencia: "1234", conta: "", carteira: "101", convenio: "1234567" };
    expect(campoLivre(d, 42)).toBe("9123456700000000004260101");
  });

  it("Caixa (SIGCB): beneficiário com DV, sequenciais com as constantes 1 e 4 e DV do campo", () => {
    const d = { banco: "104", agencia: "1234", conta: "", carteira: "", convenio: "123456" };
    const campo = campoLivre(d, 42);
    expect(campo.slice(0, 7)).toBe("1234560");
    expect(campo[10]).toBe("1");
    expect(campo[14]).toBe("4");
    expect(campo.slice(15, 24)).toBe("000000042");
    expect(campo[24]).toBe(dvCaixa(campo.slice(0, 24)));
  });

  it("todos os bancos fecham 44 dígitos e a linha volta para o mesmo código", () => {
    for (const d of [
      { banco: "001", agencia: "1", conta: "2", carteira: "17", convenio: "7654321" },
      { banco: "033", agencia: "1", conta: "", carteira: "101", convenio: "765432" },
      { banco: "104", agencia: "1", conta: "", carteira: "", convenio: "765432" },
      { banco: "237", agencia: "1", conta: "2", carteira: "09", convenio: "" },
      { banco: "341", agencia: "1", conta: "2", carteira: "109", convenio: "" },
    ]) {
      const b = montarBoleto(d, 7, venc, 9_990);
      expect(b.codigoBarras).toMatch(/^\d{44}$/);
      expect(b.codigoBarras.slice(0, 3)).toBe(d.banco);
      expect(b.codigoBarras.slice(9, 19)).toBe("0000009990");
      expect(codigoDaLinha(b.linhaDigitavel)).toBe(b.codigoBarras);
    }
  });

  it("banco sem layout, carteira ou convênio faltando: lista o que falta", () => {
    expect(faltasCobranca({ banco: "999", agencia: "1", conta: "2", carteira: "1", convenio: "" })[0]).toContain("banco 999");
    expect(faltasCobranca({ banco: "341", agencia: "1", conta: "2", carteira: "", convenio: "" })).toEqual(["Informe a carteira de cobrança."]);
    expect(faltasCobranca({ banco: "001", agencia: "1", conta: "2", carteira: "17", convenio: "123" })).toEqual(["O boleto do Banco do Brasil usa convênio de 7 dígitos."]);
    expect(() => montarBoleto({ banco: "341", agencia: "", conta: "2", carteira: "109", convenio: "" }, 1, venc, 100)).toThrow("agência");
  });

  it("nosso número além da faixa do banco é recusado", () => {
    expect(() => nossoNumero({ banco: "341", agencia: "1", conta: "2", carteira: "109", convenio: "" }, 100_000_000)).toThrow("faixa");
  });
});

describe("Z2: Intercalado 2 de 5", () => {
  it("início estreito-estreito-estreito-estreito, pares intercalados e fim largo-estreito-estreito", () => {
    // "00": barras de 0 (EELLE) e espaços de 0 (EELLE)
    expect(barrasI25("00")).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 1, 1, 3, 1, 1]);
    // "19": barras de 1 (LEEEL) e espaços de 9 (ELELE)
    expect(barrasI25("19").slice(4, 14)).toEqual([3, 1, 1, 3, 1, 1, 1, 3, 3, 1]);
  });

  it("44 dígitos dão 405 módulos (cada par 18, início 4, fim 5); quantidade ímpar é recusada", () => {
    expect(barrasI25(CODIGO_BB).reduce((a, n) => a + n, 0)).toBe(405);
    expect(barrasI25(CODIGO_BB)).toHaveLength(4 + 22 * 10 + 3);
    expect(() => barrasI25("123")).toThrow("par");
  });
});
