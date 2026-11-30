// Spec 13 (Z4, R12): o relatório de impostos soma os créditos de ICMS, PIS e COFINS da NF-e (contas
// 1.1.21/22/23) como impostos a recuperar, separados dos impostos sobre vendas, e continua conferindo com o razão.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { changeStatus } from "@/lib/servicos/documentos";
import { criarContaDaNFe } from "@/lib/servicos/compras";
import { enviarParaCaixa } from "@/lib/servicos/documentos-recebidos";
import { reportImpostos } from "@/lib/servicos/relatorios/contabeis";
import { comoUsuario } from "./sessao";
import { NFE_COM_IMPOSTOS } from "../fixtures/nfe";

const pastaArquivos = mkdtempSync(path.join(tmpdir(), "prumo-r12-nfe-"));
beforeAll(async () => {
  process.env.STORAGE_DIR = pastaArquivos;
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  delete process.env.STORAGE_DIR;
  rmSync(pastaArquivos, { recursive: true, force: true });
  await prisma.$disconnect();
});

/** Linhas do relatório de novembro/2026 (mês da emissão da nota) por componente: [sobre vendas, a recuperar]. */
async function relatorio() {
  const r = await reportImpostos({ inicio: "2026-11-01", fim: "2026-11-30" });
  const linha = (nome: string) => r.rows.find((x) => x.cells[0] === nome)?.cells ?? [nome, 0, 0, 0];
  const diferenca = r.rows.find((x) => x.kind === "grand")!.cells[3];
  const razao = r.rows.find((x) => x.cells[0] === "Movimento das contas de impostos no razão")!.cells[3];
  return { ICMS: linha("ICMS").slice(1, 4), PIS: linha("PIS").slice(1, 4), COFINS: linha("COFINS").slice(1, 4), diferenca, razao };
}

describe("relatório de impostos com os créditos da NF-e [R12, X11]", () => {
  it("o crédito de ICMS, PIS e COFINS entra em 'a recuperar' e o relatório confere com o razão", async () => {
    await prisma.document.updateMany({ where: { nfeKey: "35261111222333000181550010000043211123456781" }, data: { nfeKey: null } });
    const aliquota = await prisma.taxRate.create({
      data: { name: "Crédito de ICMS, PIS e COFINS (R12)", kind: "PURCHASES", components: { create: [{ name: "ICMS a recuperar", rate: 12 }, { name: "PIS a recuperar", rate: 1.65 }, { name: "COFINS a recuperar", rate: 7.6 }] } },
    });
    const [arquivo] = await enviarParaCaixa([{ nome: "r12.xml", bytes: new TextEncoder().encode(NFE_COM_IMPOSTOS) }]);
    const [id] = await criarContaDaNFe(arquivo.id, { taxRateId: aliquota.id });

    const antes = await relatorio();
    await changeStatus(id, "approve", "Teste");
    const depois = await relatorio();

    // [sobre vendas, a recuperar, saldo a recolher]
    const delta = (k: "ICMS" | "PIS" | "COFINS") => [0, 1, 2].map((i) => Number(depois[k][i]) - Number(antes[k][i]));
    expect({ ICMS: delta("ICMS"), PIS: delta("PIS"), COFINS: delta("COFINS") }).toEqual({ ICMS: [0, 4_560, -4_560], PIS: [0, 609, -609], COFINS: [0, 2_807, -2_807] });
    // B5: o movimento das contas de impostos no razão (1.1.20) também conta o crédito, e a conciliação fecha
    expect(Number(depois.razao) - Number(antes.razao)).toBe(-7_976);
    expect(depois.diferenca).toBe(antes.diferenca);
    // o crédito fica em 1.1.20 (Impostos a recuperar), a conta do crédito
    const recuperar = await prisma.account.findFirstOrThrow({ where: { systemKey: "TAX_RECOVERABLE" } });
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "BILL", sourceId: id, status: "POSTED" }, include: { lines: true } });
    expect(j.lines.filter((l) => l.accountId === recuperar.id).reduce((s, l) => s + l.debit, 0)).toBe(7_976);
  });
});
