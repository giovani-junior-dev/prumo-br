// Avisos do sino: um por tipo de documento aguardando aprovação, com o link da aba certa.

export type ApprovalCounts = Record<"INVOICE" | "BILL" | "PURCHASE_ORDER" | "CREDIT_NOTE" | "EXPENSE", number>;

const APPROVALS: { key: keyof ApprovalCounts; href: string; one: string; many: string; status: string }[] = [
  { key: "INVOICE", href: "/vendas/faturas?aba=aprovacao", one: "fatura", many: "faturas", status: "aguardando aprovação" },
  { key: "BILL", href: "/compras/contas?aba=aprovacao", one: "conta a pagar", many: "contas a pagar", status: "aguardando aprovação" },
  { key: "PURCHASE_ORDER", href: "/compras/pedidos?aba=aprovacao", one: "pedido de compra", many: "pedidos de compra", status: "aguardando aprovação" },
  { key: "CREDIT_NOTE", href: "/vendas/faturas?aba=aprovacao", one: "nota de crédito", many: "notas de crédito", status: "aguardando aprovação" },
  { key: "EXPENSE", href: "/compras/despesas?aba=revisar", one: "despesa enviada", many: "despesas enviadas", status: "para revisar" },
];

export function approvalNotifications(counts: ApprovalCounts): { href: string; text: string }[] {
  return APPROVALS.filter((a) => counts[a.key] > 0).map((a) => ({ href: a.href, text: `${counts[a.key]} ${counts[a.key] === 1 ? a.one : a.many} ${a.status}` }));
}
