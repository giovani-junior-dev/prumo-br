import { describe, expect, it } from "vitest";
import { LINHAS_PREVIA, previaDoBanco } from "@/components/banco/previa-regra";

// Spec 14 (R32): a prévia do editor de regra acompanha o banco escolhido.
describe("previaDoBanco", () => {
  const linhas = [
    ...Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, bankAccountId: "A" })),
    { id: "b0", bankAccountId: "B" },
  ];

  it("com banco escolhido, só as linhas dele", () => {
    expect(previaDoBanco(linhas, "B").map((l) => l.id)).toEqual(["b0"]);
  });

  it("sem banco (regra para todos), as mais recentes de todos, até o limite", () => {
    expect(previaDoBanco(linhas, "")).toHaveLength(LINHAS_PREVIA);
    expect(previaDoBanco(linhas, "")[0].id).toBe("a0");
  });
});
