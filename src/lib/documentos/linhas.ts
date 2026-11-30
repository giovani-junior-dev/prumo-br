// Regras das linhas de documento e de lançamento, sem banco nem React.

type AccountTax = { id: string; taxRateId: string | null };

/** Alíquota padrão da conta, se ela vale para este documento (venda ou compra); senão "". */
export function defaultTaxFor(accountId: string, accounts: AccountTax[], allowed: string[]): string {
  const tax = accounts.find((a) => a.id === accountId)?.taxRateId;
  return tax && allowed.includes(tax) ? tax : "";
}

/**
 * Alíquota da linha depois de trocar a conta. Linha sem alíquota, ou com a alíquota que veio
 * da conta anterior, passa a usar a da nova conta. Alíquota escolhida pelo usuário fica.
 */
export function taxOnAccountChange(line: { accountId: string; taxRateId: string }, accountId: string, accounts: AccountTax[], allowed: string[], manterAliquota = false): string {
  // spec 13 (N2): na conta a pagar com crédito da NF-e, a alíquota não muda com a conta (o crédito já está nas linhas de crédito)
  if (manterAliquota) return line.taxRateId;
  const fromPrevious = defaultTaxFor(line.accountId, accounts, allowed);
  if (!line.taxRateId || line.taxRateId === fromPrevious) return defaultTaxFor(accountId, accounts, allowed);
  return line.taxRateId;
}

/** Spec 13: linha de crédito da NF-e (alíquota técnica CREDITO_NFE_*). */
export const ehLinhaDeCredito = (line: { taxRateId: string | null }, tecnicas: string[]) => !!line.taxRateId && tecnicas.includes(line.taxRateId);

/** Spec 13 (M2): alíquotas oferecidas na linha: sem as técnicas do crédito; a linha de crédito só mostra a dela (travada). */
export function aliquotasDaLinha<T extends { id: string }>(permitidas: T[], line: { taxRateId: string }, tecnicas: string[]): T[] {
  if (ehLinhaDeCredito(line, tecnicas)) return permitidas.filter((r) => r.id === line.taxRateId);
  return permitidas.filter((r) => !tecnicas.includes(r.id));
}

/** Spec 13 (S6): contas oferecidas na linha: 1.1.20 só na linha de crédito, e a linha de crédito só tem 1.1.20. */
export function contasDaLinha<T extends { id: string }>(contas: T[], line: { taxRateId: string }, tecnicas: string[], contaCredito: string | null): T[] {
  if (!contaCredito) return contas;
  return ehLinhaDeCredito(line, tecnicas) ? contas.filter((c) => c.id === contaCredito) : contas.filter((c) => c.id !== contaCredito);
}

/** Linha copiada de documento (forma mínima para tirar o crédito da NF-e). */
export interface LinhaCopiada {
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  taxRateId: string | null;
}

/**
 * Spec 13 (N5): linhas de uma cópia sem o crédito da NF-e (crédito só nasce da NF-e). As linhas de crédito
 * saem e o valor delas volta para as linhas de despesa, na proporção do valor de cada uma (resto de centavos
 * pela maior fração), com o total igual. Linha que não divide em centavos exatos vira quantidade 1, com a
 * quantidade na descrição.
 */
export function linhasSemCredito<T extends LinhaCopiada>(linhas: T[], tecnicas: string[]): T[] {
  const credito = linhas.filter((l) => ehLinhaDeCredito(l, tecnicas));
  if (!credito.length) return linhas;
  const valor = (l: LinhaCopiada) => Math.round(l.quantity * l.unitPrice * (1 - (l.discountPct || 0) / 100));
  const devolver = credito.reduce((s, l) => s + valor(l), 0);
  const despesas = linhas.filter((l) => !ehLinhaDeCredito(l, tecnicas));
  if (!despesas.length) return credito.map((l) => ({ ...l, taxRateId: null }));
  const pesos = despesas.map((l) => Math.max(0, valor(l)));
  const soma = pesos.reduce((s, p) => s + p, 0);
  const exato = pesos.map((p) => (soma ? (devolver * p) / soma : devolver / despesas.length));
  const partes = exato.map(Math.floor);
  let resto = devolver - partes.reduce((s, p) => s + p, 0);
  for (const { i } of exato.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f)) {
    if (resto <= 0) break;
    partes[i]++;
    resto--;
  }
  return despesas.map((l, i) => {
    if (!partes[i]) return l;
    const novo = valor(l) + partes[i];
    if (!l.discountPct && l.quantity > 0 && Number.isInteger(novo / l.quantity)) return { ...l, unitPrice: novo / l.quantity };
    const qtd = l.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
    return { ...l, quantity: 1, unitPrice: novo, discountPct: 0, description: l.quantity === 1 ? l.description : `${l.description} (${qtd} un.)` };
  });
}

/**
 * Spec 13 (S8): linha nova ou produto numa conta a pagar com crédito da NF-e começa "Sem imposto": a alíquota
 * padrão (da conta ou do produto) poria o crédito em dobro.
 */
export function semImpostoComCredito<T extends { taxRateId: string }>(line: T, comCredito: boolean): T {
  return comCredito ? { ...line, taxRateId: "" } : line;
}

/** Ao escolher produto: a alíquota do produto vence; sem ela, vale a da conta. */
export function taxOnItemPick(itemTax: string | null, accountId: string, accounts: AccountTax[], allowed: string[]): string {
  return itemTax || defaultTaxFor(accountId, accounts, allowed);
}

/** Alíquotas que valem no documento: as do lado dele (venda ou compra) e as isentas. */
export function allowedTaxIds(rates: { id: string; kind: string }[], isSale: boolean): string[] {
  return rates.filter((r) => r.kind === "EXEMPT" || r.kind === (isSale ? "SALES" : "PURCHASES")).map((r) => r.id);
}

/** Move a linha `from` para a posição `to`. Fora dos limites devolve a mesma lista. */
export function moveLine<T>(lines: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= lines.length || to >= lines.length) return lines;
  const out = [...lines];
  const [moved] = out.splice(from, 1);
  out.splice(to, 0, moved);
  return out;
}

/** Acrescenta `n` linhas novas no fim. */
export function addLines<T>(lines: T[], n: number, make: () => T): T[] {
  return [...lines, ...Array.from({ length: n }, make)];
}

type ItemForLine = { id: string; name: string; description: string; price: number; accountId: string | null; taxRateId: string | null };

/** Campos da linha ao escolher um produto: descrição, preço (texto "49,90"), conta e alíquota. */
export function lineFromItem(item: ItemForLine, currentAccountId: string, accounts: AccountTax[], allowed: string[]) {
  const accountId = item.accountId ?? currentAccountId;
  return {
    itemId: item.id,
    description: item.description || item.name,
    unitPrice: (item.price / 100).toFixed(2).replace(".", ","),
    accountId,
    taxRateId: taxOnItemPick(item.taxRateId, accountId, accounts, allowed),
  };
}
