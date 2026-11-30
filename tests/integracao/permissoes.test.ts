// Spec 01, fase 4: rotas de API conferem sessão e papel.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { exigirAdmin, exigirEscrita, requireApi } from "@/lib/permissoes";
import { GET as exportarDocumentos } from "@/app/api/exportar/documentos/route";
import { GET as exportarProdutos } from "@/app/api/exportar/produtos/route";
import { GET as exportarPlano } from "@/app/api/exportar/plano-de-contas/route";
import { GET as relatorio } from "@/app/api/relatorios/[slug]/route";
import { GET as pdf } from "@/app/api/documentos/[id]/pdf/route";
import { saveDocument } from "@/lib/servicos/documentos";
import { today } from "@/lib/contabil/datas";
import { comoUsuario, destinoDoRedirect } from "./sessao";

afterAll(() => prisma.$disconnect());

const req = (path: string) => new Request(`http://localhost${path}`);

async function rotas(): Promise<[string, () => Promise<Response>][]> {
  const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
  const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 1_000 }] }, "draft", "Teste");
  return [
    ["exportar/documentos", () => exportarDocumentos(req("/api/exportar/documentos?tipo=INVOICE"))],
    ["exportar/produtos", () => exportarProdutos()],
    ["exportar/plano-de-contas", () => exportarPlano()],
    ["relatorios/dre", () => relatorio(req("/api/relatorios/dre"), { params: Promise.resolve({ slug: "dre" }) })],
    ["documentos/pdf", () => pdf(req(`/api/documentos/${id}/pdf`), { params: Promise.resolve({ id }) })],
  ];
}

describe("rotas de API", () => {
  it("sem sessão respondem 401", async () => {
    await comoUsuario(null);
    for (const [nome, chamar] of await rotas()) expect((await chamar()).status, nome).toBe(401);
  });

  it.each(["LEITURA", "FINANCEIRO", "ADMIN"] as const)("exportações e PDF abrem para %s", async (papel) => {
    await comoUsuario(papel);
    for (const [nome, chamar] of await rotas()) expect((await chamar()).status, nome).toBe(200);
  });
});

describe("requireApi", () => {
  it("401 sem sessão, 403 sem o papel, usuário quando pode", async () => {
    await comoUsuario(null);
    expect(await requireApi(["ADMIN", "FINANCEIRO"])).toMatchObject({ status: 401 });
    await comoUsuario("LEITURA");
    expect(await requireApi(["ADMIN", "FINANCEIRO"])).toMatchObject({ status: 403 });
    await comoUsuario("FINANCEIRO");
    expect(await requireApi(["ADMIN", "FINANCEIRO"])).toMatchObject({ role: "FINANCEIRO" });
  });
});

describe("toda rota de API usa requireApi", () => {
  it("nenhuma rota fora do login confere só a sessão", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const raiz = path.resolve(__dirname, "..", "..", "src", "app", "api");
    const arquivos = (readdirSync(raiz, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts") && !f.includes("[...nextauth]"));
    expect(arquivos.length).toBeGreaterThan(0);
    // A API pública (/api/v1, spec 03) confere o token com autenticarApi;
    // webhooks (/api/webhooks/*) conferem o token do provedor com receberWebhook.
    const guarda = (f: string) =>
      /^v1[\\/]/.test(f) ? "autenticarApi(" : /^webhooks[\\/]/.test(f) ? "receberWebhook(" : "requireApi(";
    const sem = arquivos.filter((f) => !readFileSync(path.join(raiz, f), "utf8").includes(guarda(f)));
    expect(sem).toEqual([]);
  });
});

describe("telas de escrita", () => {
  it("LEITURA volta para a lista com aviso; quem grava passa", async () => {
    await comoUsuario("LEITURA");
    expect(await destinoDoRedirect(exigirEscrita("/compras/despesas"))).toBe("/compras/despesas?aviso=somente-leitura");
    expect(await destinoDoRedirect(exigirEscrita("/vendas/faturas?aba=todas"))).toBe("/vendas/faturas?aba=todas&aviso=somente-leitura");
    await comoUsuario("FINANCEIRO");
    expect((await exigirEscrita("/compras/despesas")).role).toBe("FINANCEIRO");
  });

  it("configurações só para administrador", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await destinoDoRedirect(exigirAdmin("/configuracoes"))).toBe("/configuracoes?aviso=so-administrador");
    await comoUsuario("ADMIN");
    expect((await exigirAdmin("/configuracoes")).role).toBe("ADMIN");
  });

  it("toda página novo/nova/editar e de configuração usa a trava", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const raiz = path.resolve(__dirname, "..", "..", "src", "app", "(app)");
    const paginas = (readdirSync(raiz, { recursive: true }) as string[])
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f.endsWith("page.tsx") && (/\/(novo|nova|editar|importar)\/page\.tsx$/.test(f) || /^configuracoes\/.+\/page\.tsx$/.test(f) || f === "vendas/produtos/[id]/page.tsx"));
    expect(paginas.length).toBeGreaterThan(10);
    const sem = paginas.filter((f) => !/exigirEscrita\(|exigirAdmin\(|<NewDocumentPage/.test(readFileSync(path.join(raiz, f), "utf8")));
    expect(sem).toEqual([]);
  });
});
