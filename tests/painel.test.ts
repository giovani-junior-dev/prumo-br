import { describe, expect, it } from "vitest";
import { approvalNotifications } from "@/lib/painel/notificacoes";
import { accountTitle, companyInitials } from "@/lib/painel/rotulos";

describe("N07: notificações de aprovação por tipo", () => {
  it("um aviso por tipo, cada um com a aba certa, sem os zerados", () => {
    const n = approvalNotifications({ INVOICE: 2, BILL: 1, PURCHASE_ORDER: 0, CREDIT_NOTE: 1, EXPENSE: 3 });
    expect(n).toEqual([
      { href: "/vendas/faturas?aba=aprovacao", text: "2 faturas aguardando aprovação" },
      { href: "/compras/contas?aba=aprovacao", text: "1 conta a pagar aguardando aprovação" },
      { href: "/vendas/faturas?aba=aprovacao", text: "1 nota de crédito aguardando aprovação" },
      { href: "/compras/despesas?aba=revisar", text: "3 despesas enviadas para revisar" },
    ]);
  });

  it("nada pendente, nenhum aviso", () => {
    expect(approvalNotifications({ INVOICE: 0, BILL: 0, PURCHASE_ORDER: 0, CREDIT_NOTE: 0, EXPENSE: 0 })).toEqual([]);
  });

  it("pedidos de compra vão para a aba de aprovação de pedidos", () => {
    expect(approvalNotifications({ INVOICE: 0, BILL: 0, PURCHASE_ORDER: 4, CREDIT_NOTE: 0, EXPENSE: 0 })).toEqual([
      { href: "/compras/pedidos?aba=aprovacao", text: "4 pedidos de compra aguardando aprovação" },
    ]);
  });
});

describe("I09: iniciais da empresa", () => {
  it("duas primeiras iniciais da razão social", () => {
    expect(companyInitials("Aurora Serviços Digitais Ltda.")).toBe("AS");
    expect(companyInitials("Café da Esquina Ltda.")).toBe("CE");
    expect(companyInitials("Prumo")).toBe("PR");
    expect(companyInitials("")).toBe("?");
  });
});

describe("I01: nome da conta bancária no painel", () => {
  it("tira o nome do banco do começo do nome da conta, seja qual for o banco", () => {
    expect(accountTitle("Banco Horizonte — Conta Movimento", "Banco Horizonte")).toBe("Conta Movimento");
    expect(accountTitle("Banco Azul - Poupança", "Banco Azul")).toBe("Poupança");
    expect(accountTitle("Conta Movimento", "Banco Horizonte")).toBe("Conta Movimento");
    expect(accountTitle("Banco Horizonte", "Banco Horizonte")).toBe("Banco Horizonte");
  });
});
