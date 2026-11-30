// Spec 08, fase 5: painel de auditoria e relatório de histórico (consultas sobre AuditLog e History).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { historico, painelAuditoria } from "@/lib/servicos/auditoria-painel";
import { GET as exportarHistorico } from "@/app/api/exportar/historico/route";
import { saveDocument } from "@/lib/servicos/documentos";
import { comoUsuario } from "./sessao";

afterAll(() => prisma.$disconnect());

const dia = (d: number, h = 12) => new Date(Date.UTC(2025, 2, d, h));
let docId = "";

beforeAll(async () => {
  // Período isolado (março de 2025) para não misturar com a auditoria dos outros testes.
  const linhas = [
    { at: dia(3), userName: "Ana", entity: "Document", action: "CREATE", summary: "Criado" },
    { at: dia(3, 15), userName: "Ana", entity: "Document", action: "STATUS", summary: "Status alterado" },
    { at: dia(4), userName: "Carlos", entity: "Journal", action: "VOID", summary: "Anulado" },
    { at: dia(5), userName: "Ana", entity: "JournalLine", action: "RECLASSIFY", summary: "Reclassificado: conta 6.1.01", before: JSON.stringify({ accountId: "a" }), after: JSON.stringify({ accountId: "b" }) },
    { at: dia(9), userName: "Carlos", entity: "StatementLine", action: "DELETE", summary: "Linha do extrato excluída: Tarifa", before: JSON.stringify({ payee: "Tarifa", amount: -500 }) },
    { at: dia(20), userName: "Ana", entity: "Contact", action: "UPDATE", summary: "Alterado: email" },
  ];
  for (const l of linhas) await prisma.auditLog.create({ data: { ...l, entityId: `id-${l.at.getTime()}` } });
  const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
  docId = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: dia(4), dueDate: dia(4), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 1_000 }] }, "draft", "Ana");
  await prisma.history.create({ data: { documentId: docId, at: dia(6), userName: "Ana", action: "Nota", detail: "Cliente pediu segunda via" } });
});

describe("painel de auditoria [C27]", () => {
  it("filtra por período: totais por tipo de ação, por dia e últimas ações", async () => {
    const p = await painelAuditoria({ de: dia(1), ate: dia(10) });
    expect(p.total).toBe(5);
    expect(p.porAcao).toEqual([
      { action: "CREATE", n: 1 },
      { action: "DELETE", n: 1 },
      { action: "RECLASSIFY", n: 1 },
      { action: "STATUS", n: 1 },
      { action: "VOID", n: 1 },
    ]);
    expect(p.porDia).toEqual([
      { dia: "2025-03-03", n: 2 },
      { dia: "2025-03-04", n: 1 },
      { dia: "2025-03-05", n: 1 },
      { dia: "2025-03-09", n: 1 },
    ]);
    expect(p.ultimas.map((u) => u.entity)).toEqual(["StatementLine", "JournalLine", "Journal", "Document", "Document"]);
  });

  it("filtra por usuário", async () => {
    const p = await painelAuditoria({ de: dia(1), ate: dia(31), usuario: "Carlos" });
    expect(p.total).toBe(2);
    expect(p.porUsuario).toEqual([{ userName: "Carlos", n: 2 }]);
    expect((await painelAuditoria({ de: dia(1), ate: dia(31) })).usuarios).toEqual(expect.arrayContaining(["Ana", "Carlos"]));
  });
});

describe("relatório de histórico e notas [C28, X29]", () => {
  it("junta History dos documentos e AuditLog, do mais novo ao mais antigo", async () => {
    const h = await historico({ de: dia(1), ate: dia(10) }, 1000, { admin: true });
    expect(h.map((x) => x.origem)).toContain("HISTORY");
    expect(h.find((x) => x.origem === "HISTORY")).toMatchObject({ entity: "Document", entityId: docId, acao: "Nota", resumo: "Cliente pediu segunda via", userName: "Ana" });
    expect(h.map((x) => x.at.getTime())).toEqual([...h.map((x) => x.at.getTime())].sort((a, b) => b - a));
  });

  it("filtros por usuário, tipo de registro e ação; antes e depois de reclassificado e linha excluída", async () => {
    expect((await historico({ de: dia(1), ate: dia(31), usuario: "Carlos" }, 1000, { admin: true })).map((x) => x.acao)).toEqual(["DELETE", "VOID"]);
    expect((await historico({ de: dia(1), ate: dia(31), tipo: "Document" }, 1000, { admin: true })).every((x) => x.entity === "Document")).toBe(true);
    const r = await historico({ de: dia(1), ate: dia(31), acao: "RECLASSIFY" }, 1000, { admin: true });
    expect(r).toHaveLength(1);
    expect(r[0].diferenca).toEqual({ accountId: { antes: "a", depois: "b" } });
    const excluida = (await historico({ de: dia(1), ate: dia(31), tipo: "StatementLine", acao: "DELETE" }, 1000, { admin: true }))[0];
    expect(excluida.diferenca).toEqual({ payee: { antes: "Tarifa", depois: null }, amount: { antes: -500, depois: null } });
    expect((await historico({ de: dia(1), ate: dia(31), acao: "HISTORICO" }, 1000, { admin: true })).every((x) => x.origem === "HISTORY")).toBe(true);
  });

  it("exporta CSV com os mesmos filtros", async () => {
    await comoUsuario("LEITURA");
    const res = await exportarHistorico(new Request("http://localhost/api/exportar/historico?de=2025-03-01&ate=2025-03-31&usuario=Carlos"));
    expect(res.status).toBe(200);
    const texto = await res.text();
    expect(texto).toContain("Linha do extrato excluída: Tarifa");
    expect(texto).not.toContain("Cliente pediu segunda via");
    await comoUsuario(null);
    expect((await exportarHistorico(new Request("http://localhost/api/exportar/historico"))).status).toBe(401);
  });
});
