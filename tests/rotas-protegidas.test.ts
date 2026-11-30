// Spec 03, correção da revisão: guarda de papel no proxy, o antigo middleware (antes do streaming da página).
import { describe, expect, it } from "vitest";
import { destinoPorPapel } from "@/lib/rotas-protegidas";

const SO_ADMIN = "/configuracoes?aviso=so-administrador";

describe("destinoPorPapel: configurações só para ADMIN", () => {
  it("qualquer subrota de /configuracoes manda FINANCEIRO e LEITURA de volta com aviso", () => {
    for (const rota of ["/configuracoes/financeiro", "/configuracoes/usuarios", "/configuracoes/email", "/configuracoes/integracoes/x"]) {
      expect(destinoPorPapel(rota, "FINANCEIRO"), rota).toBe(SO_ADMIN);
      expect(destinoPorPapel(rota, "LEITURA"), rota).toBe(SO_ADMIN);
      expect(destinoPorPapel(rota, "ADMIN"), rota).toBeNull();
    }
  });

  it("a lista /configuracoes e rotas parecidas ficam abertas", () => {
    expect(destinoPorPapel("/configuracoes", "LEITURA")).toBeNull();
    expect(destinoPorPapel("/configuracoes/", "LEITURA")).toBeNull();
    expect(destinoPorPapel("/configuracoesx", "LEITURA")).toBeNull();
  });
});

describe("destinoPorPapel: telas de escrita só para ADMIN e FINANCEIRO", () => {
  const casos: [string, string][] = [
    ["/vendas/faturas/nova", "/vendas/faturas"],
    ["/vendas/orcamentos/novo", "/vendas/orcamentos"],
    ["/vendas/produtos/novo", "/vendas/produtos"],
    ["/compras/contas/nova", "/compras/contas"],
    ["/compras/pedidos/novo", "/compras/pedidos"],
    ["/compras/despesas/nova", "/compras/despesas"],
    ["/contabilidade/lancamentos/novo", "/contabilidade/lancamentos"],
    ["/contabilidade/ativos/novo", "/contabilidade/ativos"],
    ["/contabilidade/ativos/importar", "/contabilidade/ativos"],
    ["/contatos/novo", "/contatos"],
    ["/contatos/abc123/editar", "/contatos/abc123"],
    ["/contatos/mesclar", "/contatos"],
    ["/projetos/novo", "/projetos"],
    ["/projetos/p1/editar", "/projetos/p1"],
    ["/projetos/p1/faturar", "/projetos/p1"],
    ["/projetos/p1/vincular", "/projetos/p1"],
    ["/vendas/produtos/ajustes/novo", "/vendas/produtos/ajustes"],
    // exceções com destino próprio
    ["/contabilidade/bancos/b1/importar", "/contabilidade/bancos/b1/transacoes"],
    ["/vendas/produtos/i1", "/vendas/produtos"],
    // spec 13 (Z12): pagamento/recebimento avulso e transferência travados no proxy
    ["/contabilidade/bancos/avulso", "/contabilidade/bancos"],
    ["/contabilidade/bancos/transferir", "/contabilidade/bancos"],
  ];

  it("LEITURA volta para a rota pai com o aviso de somente leitura", () => {
    for (const [rota, pai] of casos) expect(destinoPorPapel(rota, "LEITURA"), rota).toBe(`${pai}?aviso=somente-leitura`);
  });

  it("ADMIN e FINANCEIRO passam", () => {
    for (const [rota] of casos) {
      expect(destinoPorPapel(rota, "ADMIN"), rota).toBeNull();
      expect(destinoPorPapel(rota, "FINANCEIRO"), rota).toBeNull();
    }
  });

  it("telas de leitura e a API não são afetadas", () => {
    for (const rota of ["/", "/vendas/faturas", "/vendas/faturas/f1", "/vendas/produtos", "/vendas/produtos/ajustes", "/vendas/produtos/categorias", "/contatos/abc123", "/projetos/p1", "/relatorios/dre", "/perfil", "/api/anexos/novo", "/contabilidade/bancos/b1/transacoes", "/contabilidade/bancos", "/contabilidade/bancos/regras"])
      expect(destinoPorPapel(rota, "LEITURA"), rota).toBeNull();
  });
});
