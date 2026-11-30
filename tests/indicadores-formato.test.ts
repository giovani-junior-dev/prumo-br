// Revisão S2 (spec 12): um formatador só para indicadores, usado pela tela de indicadores e pelo painel.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ler = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("S2: formatador único dos indicadores", () => {
  it("a tela de indicadores não tem formatador próprio e usa formatarIndicador da lib de relatórios", () => {
    const tela = ler("src/app/(app)/relatorios/indicadores/page.tsx");
    expect(tela).not.toMatch(/function fmt\(/);
    expect(tela).toMatch(/import \{[^}]*formatarIndicador[^}]*\} from "@\/lib\/relatorios\/tabela"/);
  });

  it("o painel usa o mesmo formatarIndicador e a lib do painel não tem cópia", () => {
    expect(ler("src/app/(app)/page.tsx")).toMatch(/import \{[^}]*formatarIndicador[^}]*\} from "@\/lib\/relatorios\/tabela"/);
    expect(ler("src/lib/painel/cartoes.ts")).not.toMatch(/function formatarIndicador\(/);
  });
});
