// Spec 13 (Z8): código contábil da conta bancária sem limite de 9 contas.
import { describe, expect, it } from "vitest";
import { proximoCodigoBancario } from "@/lib/contabil/contas-bancarias";

const PLANO = ["1.1.01", "1.1.02", "1.1.10", "1.1.20", "1.1.30", "1.1.40", "1.2.01", "2.1.01", "6.1.11"];

describe("proximoCodigoBancario [C02]", () => {
  it("segue o grupo 1.1.0x enquanto há vaga, sem preencher buraco", () => {
    expect(proximoCodigoBancario([])).toBe("1.1.01");
    expect(proximoCodigoBancario(PLANO)).toBe("1.1.03");
    expect(proximoCodigoBancario(["1.1.01", "1.1.04", "1.1.10"])).toBe("1.1.05");
  });

  it("a décima conta ganha um nível abaixo de 1.1.09, sem colidir com 1.1.10", () => {
    const ate9 = [...PLANO, "1.1.03", "1.1.04", "1.1.05", "1.1.06", "1.1.07", "1.1.08", "1.1.09"];
    expect(proximoCodigoBancario(ate9)).toBe("1.1.09.01");
    expect(proximoCodigoBancario([...ate9, "1.1.09.01"])).toBe("1.1.09.02");
    expect(proximoCodigoBancario([...ate9, "1.1.09.98"])).toBe("1.1.09.99");
    expect(proximoCodigoBancario([...ate9, "1.1.09.99"])).toBe("1.1.09.99.01");
  });

  it("não se esgota: 500 contas com código único, na ordem de criação e antes de 1.1.10", () => {
    const codigos = [...PLANO];
    const novos: string[] = [];
    for (let i = 0; i < 500; i++) {
      const c = proximoCodigoBancario(codigos);
      codigos.push(c);
      novos.push(c);
    }
    expect(new Set(novos).size).toBe(500);
    for (const c of novos) expect(c, c).toMatch(/^1\.1\.0[1-9](\.\d{2})*$/);
    // ordem do banco (binária) e dos relatórios (localeCompare) iguais à ordem de criação
    expect([...novos].sort()).toEqual(novos);
    expect([...novos].sort((a, b) => a.localeCompare(b))).toEqual(novos);
    const todos = [...codigos].sort((a, b) => a.localeCompare(b));
    expect(todos.indexOf("1.1.10")).toBe(todos.indexOf(novos.at(-1)!) + 1);
  });

  it("ignora códigos fora do grupo de bancos (ex.: 1.1.91 de outra conta)", () => {
    expect(proximoCodigoBancario([...PLANO, "1.1.91", "1.1.0", "1.1.0a"])).toBe("1.1.03");
  });
});
