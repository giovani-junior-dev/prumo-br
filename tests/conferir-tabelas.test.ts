import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs sem arquivo de declaração
import { tabelasSemQuadro } from "../scripts/conferir-tabelas.mjs";

describe("conferir-tabelas: tabelasSemQuadro", () => {
  it("aceita <table> filha direta de elemento com overflow-x-auto no className", () => {
    const codigo = `
      export function ComQuadro() {
        return (
          <div className="w-full overflow-x-auto rounded border">
            <table className="w-full">
              <tbody><tr><td>ok</td></tr></tbody>
            </table>
          </div>
        );
      }
    `;
    expect(tabelasSemQuadro(codigo)).toEqual([]);
  });

  it("reporta a linha de <table> sem overflow-x-auto no pai direto", () => {
    const codigo = [
      "export function SemQuadro() {",
      "  return (",
      '    <div className="p-4">',
      "      <table>",
      "        <tbody><tr><td>falha</td></tr></tbody>",
      "      </table>",
      "    </div>",
      "  );",
      "}",
    ].join("\n");
    expect(tabelasSemQuadro(codigo)).toEqual([4]);
  });

  it("aceita <Table> de @/components/ui/table sem exigir wrapper extra", () => {
    const codigo = `
      import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
      export function TabelaUi() {
        return (
          <div className="p-4">
            <Table>
              <TableBody>
                <TableRow><TableCell>ok</TableCell></TableRow>
              </TableBody>
            </Table>
          </div>
        );
      }
    `;
    expect(tabelasSemQuadro(codigo)).toEqual([]);
  });

  it("reporta tabela aninhada cujo pai direto não tem overflow-x-auto", () => {
    const codigo = [
      "export function Aninhada() {",
      "  return (",
      '    <div className="overflow-x-auto">',
      '      <div className="p-2">',
      "        <table>",
      "          <tbody><tr><td>aninhada</td></tr></tbody>",
      "        </table>",
      "      </div>",
      "    </div>",
      "  );",
      "}",
    ].join("\n");
    expect(tabelasSemQuadro(codigo)).toEqual([5]);
  });

  it("reporta múltiplas tabelas sem quadro e ignora as que têm quadro", () => {
    const codigo = [
      "export function Mista() {",
      "  return (",
      "    <>",
      '      <div className="overflow-x-auto">',
      "        <table><tbody /></table>",
      "      </div>",
      "      <section>",
      "        <table><tbody /></table>",
      "      </section>",
      "      <table><tbody /></table>",
      "    </>",
      "  );",
      "}",
    ].join("\n");
    expect(tabelasSemQuadro(codigo)).toEqual([8, 10]);
  });
});
