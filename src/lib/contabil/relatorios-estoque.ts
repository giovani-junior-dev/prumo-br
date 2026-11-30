// Cálculos puros dos relatórios de estoque (spec 11, fase 4). Custo e preço em centavos.

export interface InventoryItem {
  id: string;
  code: string;
  name: string;
  quantity: number;
  costPrice: number | null;
}

/** Itens com quantidade em estoque, custo médio das compras (sem compras: custo cadastrado) e valor. */
export function inventoryList(items: InventoryItem[], purchases: { itemId: string; quantity: number; amount: number }[]) {
  const bought = new Map<string, { q: number; v: number }>();
  for (const p of purchases) {
    const cur = bought.get(p.itemId) ?? { q: 0, v: 0 };
    cur.q += p.quantity;
    cur.v += p.amount;
    bought.set(p.itemId, cur);
  }
  const rows = items
    .map((i) => {
      const b = bought.get(i.id);
      const avgCost = b && b.q > 0 ? Math.round(b.v / b.q) : (i.costPrice ?? 0);
      return { ...i, avgCost, value: Math.round(i.quantity * avgCost) };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
  return { rows, totalValue: rows.reduce((s, r) => s + r.value, 0) };
}

/** Vendas por item no período: quantidade e receita líquida de devoluções, preço médio. */
export function salesByItem(lines: { itemId: string; code: string; name: string; docType: string; quantity: number; amount: number }[]) {
  const map = new Map<string, { itemId: string; code: string; name: string; quantity: number; revenue: number; avgPrice: number }>();
  for (const l of lines) {
    const sign = l.docType === "CREDIT_NOTE" ? -1 : 1;
    const cur = map.get(l.itemId) ?? { itemId: l.itemId, code: l.code, name: l.name, quantity: 0, revenue: 0, avgPrice: 0 };
    cur.quantity += sign * l.quantity;
    cur.revenue += sign * l.amount;
    cur.avgPrice = cur.quantity ? Math.round(cur.revenue / cur.quantity) : 0;
    map.set(l.itemId, cur);
  }
  const rows = [...map.values()].sort((a, b) => b.revenue - a.revenue);
  return { rows, totalRevenue: rows.reduce((s, r) => s + r.revenue, 0) };
}
