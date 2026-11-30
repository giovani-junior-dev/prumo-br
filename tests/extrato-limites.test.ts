// Spec 14, revisão F1: extrato bancário (CSV e OFX) recusa campo de texto acima do limite, com a linha, o campo e o limite.
import { describe, expect, it } from "vitest";
import { parseStatement } from "@/lib/contabil/conciliacao";
import { LIMITES } from "@/lib/limites";

const x = (n: number) => "X".repeat(n);

describe("F1 limite de texto no extrato bancário", () => {
  it("CSV: favorecido, memo e referência acima do limite viram erro com a linha, o campo e o limite", () => {
    const csv = `data;favorecido;memo;referencia;valor\n01/02/2026;Padaria;;;-10,00\n02/02/2026;${x(LIMITES.descricao + 1)};${x(LIMITES.descricao + 1)};${x(LIMITES.referencia + 1)};100,00\n`;
    expect(() => parseStatement("extrato.csv", csv)).toThrow(
      `Linha 3, favorecido: no máximo ${LIMITES.descricao} caracteres (o texto tem ${LIMITES.descricao + 1}). ` +
        `Linha 3, memo: no máximo ${LIMITES.descricao} caracteres (o texto tem ${LIMITES.descricao + 1}). ` +
        `Linha 3, referência: no máximo ${LIMITES.referencia} caracteres (o texto tem ${LIMITES.referencia + 1}). Nada foi importado.`,
    );
  });

  it("OFX: NAME, MEMO e FITID acima do limite viram erro com a transação, o campo e o limite", () => {
    const ofx = `<OFX><STMTTRN><DTPOSTED>20260201<TRNAMT>100.00<NAME>${x(LIMITES.descricao + 1)}\n<MEMO>ok\n<FITID>${x(LIMITES.fitId + 1)}\n</STMTTRN>`;
    expect(() => parseStatement("e.ofx", ofx)).toThrow(
      `Transação 1, favorecido: no máximo ${LIMITES.descricao} caracteres (o texto tem ${LIMITES.descricao + 1}). ` +
        `Transação 1, FITID: no máximo ${LIMITES.fitId} caracteres (o texto tem ${LIMITES.fitId + 1}). Nada foi importado.`,
    );
  });

  it("no limite exato o extrato entra inteiro", () => {
    const csv = `data;favorecido;memo;referencia;valor\n01/02/2026;${x(LIMITES.descricao)};${x(LIMITES.descricao)};${x(LIMITES.referencia)};100,00\n`;
    expect(parseStatement("extrato.csv", csv)[0]).toMatchObject({ payee: x(LIMITES.descricao), description: x(LIMITES.descricao), reference: x(LIMITES.referencia) });
    const ofx = `<OFX><STMTTRN><DTPOSTED>20260201<TRNAMT>100.00<NAME>Ana\n<FITID>${x(LIMITES.fitId)}\n</STMTTRN>`;
    expect(parseStatement("e.ofx", ofx)[0].fitId).toBe(x(LIMITES.fitId));
  });
});
