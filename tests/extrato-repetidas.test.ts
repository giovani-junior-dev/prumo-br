import { describe, expect, it } from "vitest";
import { separarNovas, type LinhaExistente, type ParsedStatementLine } from "@/lib/contabil/conciliacao";

const data = new Date("2026-11-02T00:00:00.000Z");
const linha = (extra: Partial<ParsedStatementLine> = {}): ParsedStatementLine => ({ date: data, payee: "Padaria", description: "", reference: "", amount: -1000, ...extra });
const existente = (extra: Partial<LinhaExistente> = {}): LinhaExistente => ({ date: data, amount: -1000, payee: "Padaria", fitId: null, ...extra });

describe("separarNovas", () => {
  it("A1: 3 linhas iguais sem existentes entram todas", () => {
    const r = separarNovas([linha(), linha(), linha()], []);
    expect(r.novas).toHaveLength(3);
    expect(r.repetidas).toBe(0);
  });

  it("A2: 1 existente igual + 3 iguais no arquivo → 2 novas, 1 repetida", () => {
    const r = separarNovas([linha(), linha(), linha()], [existente()]);
    expect(r.novas).toHaveLength(2);
    expect(r.repetidas).toBe(1);
  });

  it("A3: existentes = o arquivo inteiro → 0 novas, todas repetidas", () => {
    const parsed = [linha(), linha(), linha({ amount: -500 })];
    const r = separarNovas(parsed, [existente(), existente(), existente({ amount: -500 })]);
    expect(r.novas).toHaveLength(0);
    expect(r.repetidas).toBe(3);
  });

  it("A4: mesmo fitId → repetida; fitId diferente com mesma chave de existente com fitId → nova", () => {
    const igual = separarNovas([linha({ fitId: "A1" })], [existente({ fitId: "A1", amount: -1, payee: "Outro" })]);
    expect(igual.novas).toHaveLength(0);
    expect(igual.repetidas).toBe(1);
    const diferente = separarNovas([linha({ fitId: "B2" })], [existente({ fitId: "A1" })]);
    expect(diferente.novas).toHaveLength(1);
    expect(diferente.repetidas).toBe(0);
  });

  it("linha com fitId casa com existente de fitId nulo pela chave; cada fitId existente casa uma vez", () => {
    expect(separarNovas([linha({ fitId: "X" })], [existente()]).repetidas).toBe(1);
    const r = separarNovas([linha({ fitId: "A1" }), linha({ fitId: "A1" })], [existente({ fitId: "A1" })]);
    expect(r.repetidas).toBe(1);
    expect(r.novas).toHaveLength(1);
  });

  it("linha sem fitId casa com existente que tem fitId", () => {
    const r = separarNovas([linha()], [existente({ fitId: "A1" })]);
    expect(r.repetidas).toBe(1);
  });

  it("data, valor e texto diferentes não casam", () => {
    const r = separarNovas([linha({ date: new Date("2026-11-03T00:00:00.000Z") }), linha({ amount: -1001 }), linha({ payee: "padaria" })], [existente()]);
    expect(r.novas).toHaveLength(3);
  });
});
