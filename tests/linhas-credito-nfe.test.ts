// Spec 13, re-revisão da frente B: regras das linhas de crédito da NF-e no editor da conta a pagar.
// M2: alíquotas técnicas fora dos seletores; S6: 1.1.20 só nas linhas de crédito; N2: trocar a conta não
// puxa a alíquota da nova conta numa conta a pagar com crédito da NF-e.
import { describe, expect, it } from "vitest";
import { aliquotasDaLinha, contasDaLinha, ehLinhaDeCredito, linhasSemCredito, semImpostoComCredito, taxOnAccountChange } from "@/lib/documentos/linhas";

const TECNICAS = ["t-icms", "t-pis", "t-cofins"];
const aliquotas = [{ id: "compra-icms" }, { id: "sem-credito" }, { id: "t-icms" }, { id: "t-pis" }, { id: "t-cofins" }];

describe("M2: alíquotas técnicas do crédito fora dos seletores", () => {
  it("linha comum não oferece as alíquotas técnicas", () => {
    expect(aliquotasDaLinha(aliquotas, { taxRateId: "" }, TECNICAS).map((a) => a.id)).toEqual(["compra-icms", "sem-credito"]);
    expect(aliquotasDaLinha(aliquotas, { taxRateId: "compra-icms" }, TECNICAS).map((a) => a.id)).toEqual(["compra-icms", "sem-credito"]);
  });

  it("a linha de crédito mostra só a própria alíquota (travada)", () => {
    expect(ehLinhaDeCredito({ taxRateId: "t-pis" }, TECNICAS)).toBe(true);
    expect(aliquotasDaLinha(aliquotas, { taxRateId: "t-pis" }, TECNICAS).map((a) => a.id)).toEqual(["t-pis"]);
  });
});
describe("S6: 1.1.20 (Impostos a recuperar) só na linha de crédito", () => {
  const contas = [{ id: "6.1.99" }, { id: "5.1.01" }, { id: "1.1.20" }];

  it("linha comum não oferece 1.1.20", () => {
    expect(contasDaLinha(contas, { taxRateId: "" }, TECNICAS, "1.1.20").map((c) => c.id)).toEqual(["6.1.99", "5.1.01"]);
  });

  it("linha de crédito só oferece 1.1.20", () => {
    expect(contasDaLinha(contas, { taxRateId: "t-icms" }, TECNICAS, "1.1.20").map((c) => c.id)).toEqual(["1.1.20"]);
  });
});

describe("N2: trocar a conta numa conta a pagar com crédito da NF-e mantém a alíquota", () => {
  const contas = [
    { id: "6.1.99", taxRateId: "sem-credito" },
    { id: "5.1.01", taxRateId: "compra-icms" },
  ];
  const permitidas = ["compra-icms", "sem-credito"];

  it("sem crédito da NF-e, vale a regra de sempre (puxa a alíquota da nova conta)", () => {
    expect(taxOnAccountChange({ accountId: "6.1.99", taxRateId: "" }, "5.1.01", contas, permitidas)).toBe("compra-icms");
  });

  it("com crédito da NF-e, a linha fica com a alíquota que tinha (cenário do revisor: 6.1.99 → 5.1.01)", () => {
    expect(taxOnAccountChange({ accountId: "6.1.99", taxRateId: "" }, "5.1.01", contas, permitidas, true)).toBe("");
  });
});

describe("N5: cópia sem o crédito da NF-e", () => {
  const linha = (description: string, quantity: number, unitPrice: number, taxRateId: string | null = null) => ({ description, quantity, unitPrice, discountPct: 0, taxRateId });
  const total = (ls: { quantity: number; unitPrice: number }[]) => ls.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice), 0);

  it("as linhas de crédito saem e o valor delas volta para as despesas, com o total igual e sem alíquota técnica", () => {
    const origem = [linha("Café", 20, 1_320), linha("Açúcar", 10, 704), linha("ICMS a recuperar da NF-e 4321", 1, 4_560, "t-icms"), linha("IPI, frete e outros", 1, 3_500)];
    const copia = linhasSemCredito(origem, TECNICAS);
    expect(copia.some((l) => l.taxRateId && TECNICAS.includes(l.taxRateId))).toBe(false);
    expect(copia).toHaveLength(3);
    expect(total(copia)).toBe(total(origem));
    for (const l of copia) expect(l.unitPrice, l.description).toBeGreaterThanOrEqual(0);
  });

  it("sem linha de crédito, a cópia é igual", () => {
    const origem = [linha("Serviço", 2, 1_000)];
    expect(linhasSemCredito(origem, TECNICAS)).toEqual(origem);
  });
});

describe("S8: linha nova e produto numa conta com crédito começam sem imposto", () => {
  it("com crédito da NF-e, a alíquota padrão (da conta ou do produto) não entra", () => {
    expect(semImpostoComCredito({ taxRateId: "compra-icms", description: "Nova" }, true)).toEqual({ taxRateId: "", description: "Nova" });
  });

  it("sem crédito, fica a alíquota padrão", () => {
    expect(semImpostoComCredito({ taxRateId: "compra-icms" }, false)).toEqual({ taxRateId: "compra-icms" });
  });
});
