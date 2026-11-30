import Link from "next/link";
import { describe, expect, it } from "vitest";
import { itemSugerido } from "@/app/(app)/relatorios/fluxo-de-caixa/itens";
import type { ProjectionItem } from "@/lib/contabil/fluxo-projecao";
import { doTipo } from "./integracao/arvore";

// Spec 14 (R27): itens das ações sugeridas do fluxo de caixa.
const item = (p: Partial<ProjectionItem>): ProjectionItem => ({ id: "x", source: "DOCUMENT", kind: "OUT", dueDate: new Date(), amount: 100, label: "Item", contactName: "Contato", ...p });

describe("itemSugerido", () => {
  it("conta a pagar e fatura viram link para o documento", () => {
    const hrefs = [item({ id: "c1", type: "BILL" }), item({ id: "f1", type: "INVOICE", kind: "IN" })].map(itemSugerido).flatMap((e) => doTipo(e, Link)).map((l) => l.props.href);
    expect(hrefs).toEqual(["/compras/contas/c1", "/vendas/faturas/f1"]);
  });

  it("lançamento manual e previsão ficam sem link", () => {
    const itens = [item({ id: "m1", source: "MANUAL" }), item({ id: "p|2026-12", source: "FORECAST" })].map(itemSugerido);
    expect(itens.flatMap((e) => doTipo(e, Link))).toEqual([]);
  });

  it("o mesmo lançamento manual repetido (recorrente) ganha chaves diferentes", () => {
    const chaves = [item({ id: "m1", source: "MANUAL" }), item({ id: "m1", source: "MANUAL" })].map(itemSugerido).map((e) => e.key);
    expect(new Set(chaves).size).toBe(2);
  });
});
