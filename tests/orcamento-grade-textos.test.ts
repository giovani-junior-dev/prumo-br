import { describe, expect, it } from "vitest";
import { aplicarGradeNoFormData, assinaturaDaGrade, editarCelula, gradeDosTextos, textosIniciais } from "@/components/relatorios/orcamento-grade-textos";

// Spec 14 (R24, R25): a grade do orçamento no navegador. O comportamento na tela está no roteiro
// scripts/roteiros/spec14d.mjs; aqui ficam as regras puras que o componente usa.
describe("R24: assinatura da grade", () => {
  const meses = (v: number) => Array(12).fill(v);

  it("muda quando o servidor manda outros valores", () => {
    expect(assinaturaDaGrade(["a"], { a: meses(0) })).not.toBe(assinaturaDaGrade(["a"], { a: meses(100) }));
  });

  it("é a mesma para os mesmos valores vindos em outro objeto (a revalidação manda props novas)", () => {
    expect(assinaturaDaGrade(["a", "b"], { a: meses(5), b: meses(7) })).toBe(assinaturaDaGrade(["a", "b"], { b: meses(7), a: meses(5) }));
  });

  it("muda quando entra conta nova sem valores", () => {
    expect(assinaturaDaGrade(["a"], { a: meses(1) })).not.toBe(assinaturaDaGrade(["a", "b"], { a: meses(1) }));
  });
});

describe("R25: a grade enviada sai do texto digitado", () => {
  it("o valor digitado numa célula entra na grade enviada sem sair do campo", () => {
    const t = editarCelula(textosIniciais(["a"], { a: Array(12).fill(0) }), "a", 1, "777");
    expect(gradeDosTextos(t).a.slice(0, 3)).toEqual([0, 77_700, 0]);
  });

  it("lê o formato brasileiro e trata vazio ou texto inválido como zero", () => {
    const t = { a: ["1.234,56", "", "abc", "-10", ...Array(8).fill("")] };
    expect(gradeDosTextos(t).a.slice(0, 4)).toEqual([123_456, 0, 0, -1_000]);
  });

  it("começa com os valores do servidor formatados e vazio onde é zero", () => {
    expect(textosIniciais(["a", "b"], { a: [123_400, ...Array(11).fill(0)] })).toEqual({ a: ["1.234,00", ...Array(11).fill("")], b: Array(12).fill("") });
  });

  it("sobrescreve a grade do FormData com o texto mais recente mesmo se o hidden input estiver defasado", () => {
    const inicial = textosIniciais(["a"], { a: [123_400, ...Array(11).fill(0)] });
    const editado = editarCelula(inicial, "a", 1, "777");
    const fd = new FormData();
    fd.set("grade", JSON.stringify(gradeDosTextos(inicial)));
    aplicarGradeNoFormData(fd, editado);
    const enviada = JSON.parse(String(fd.get("grade")));
    expect(enviada.a.slice(0, 3)).toEqual([123_400, 77_700, 0]);
  });
});
