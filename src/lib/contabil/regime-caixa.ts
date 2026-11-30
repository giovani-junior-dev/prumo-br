// Regime caixa: receitas, despesas e impostos de documentos reconhecidos no pagamento, não na emissão.
import type { LedgerRow } from "./relatorios";

export interface CashBasisRow extends LedgerRow {
  journalId: string;
  sourceType: string;
  documentId: string | null;
  /** Rastreio da linha (no regime caixa vem da linha do documento). */
  tracking1Id?: string | null;
  tracking2Id?: string | null;
}

export interface CashPayment {
  journalId: string;
  documentId: string;
  amount: number;
}

/** Reembolso de despesas de funcionários: o lançamento do reembolso e os lançamentos das despesas que ele pagou. */
export interface ReembolsoCaixa {
  journalId: string;
  despesas: string[];
}

/** Crédito do contato (adiantamento ou pagamento a maior) usado num documento. */
export interface CreditoAplicado {
  /** Lançamento do crédito, na data do pagamento que o gerou. */
  journalId: string;
  documentId: string;
  amount: number;
}

export interface OpcoesCaixa {
  /** Conta de reembolsos a pagar (EXPENSE_CLAIMS). */
  contaReembolsos?: string;
  reembolsos?: ReembolsoCaixa[];
  /** Lançamentos de despesas pagas sem vínculo com o reembolso (dados antigos): ficam como estão. */
  despesasLegado?: string[];
  creditos?: CreditoAplicado[];
}

const DOC_SOURCES = ["INVOICE", "CREDIT_NOTE", "BILL"];

/** Divide `total` na proporção de `weights`, em centavos, sem perder nem sobrar (maior resto). */
export function allocate(total: number, weights: number[]): number[] {
  const sumW = weights.reduce((s, w) => s + w, 0);
  if (!sumW) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sumW);
  const out = raw.map((v) => Math.trunc(v));
  let rest = total - out.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => ({ i, frac: Math.abs(v - Math.trunc(v)) })).sort((a, b) => b.frac - a.frac);
  const step = Math.sign(rest);
  for (let k = 0; rest !== 0 && k < order.length; k++, rest -= step) out[order[k].i] += step;
  return out;
}

/**
 * Troca `valor` de uma linha de controle (clientes, fornecedores, reembolsos) pelas linhas de origem
 * (documento ou despesas), proporcionais e na data e no lançamento da linha. Sinal em relação à origem:
 * 100% do valor repete as linhas de origem. Sem total de controle ou sem linhas, devolve null.
 */
function converter(r: CashBasisRow, fonte: CashBasisRow[], controle: Set<string>, valor: number): CashBasisRow[] | null {
  const total = fonte.filter((x) => controle.has(x.accountId)).reduce((s, x) => s + Math.abs(x.debit - x.credit), 0);
  const lines = fonte.filter((x) => !controle.has(x.accountId));
  if (!total || !lines.length) return null;
  const net = lines.map((x) => x.credit - x.debit);
  const share = allocate(Math.round((valor * net.reduce((s, v) => s + v, 0)) / total), net);
  const out: CashBasisRow[] = [];
  lines.forEach((x, i) => {
    const v = share[i];
    if (v) out.push({ ...x, journalId: r.journalId, sourceType: r.sourceType, date: r.date, debit: v < 0 ? -v : 0, credit: v > 0 ? v : 0 });
  });
  return out;
}

const valorDa = (r: CashBasisRow) => Math.abs(r.debit - r.credit);

/** A linha com outro valor, do mesmo lado. */
const comValor = (r: CashBasisRow, v: number): CashBasisRow => (r.credit > r.debit ? { ...r, debit: 0, credit: v } : { ...r, debit: v, credit: 0 });

/**
 * Converte o razão de competência para caixa.
 * - Lançamento do documento (fatura, nota de crédito, conta a pagar) sai do relatório.
 * - Lançamento de pagamento troca a conta de controle (clientes/fornecedores) pelas linhas do documento,
 *   na proporção paga e na data do pagamento.
 * - Nota de crédito aplicada em fatura (ALLOCATION): cada lado vira as linhas do seu documento, na data da aplicação.
 * - Crédito do contato usado em documento: a parte usada do lançamento do crédito vira as linhas do documento,
 *   na data em que o crédito foi recebido ou pago; o que não foi usado fica na conta de controle.
 * - Despesa de funcionário reembolsável sai na aprovação e entra no reembolso, na conta de cada despesa.
 *   Despesa paga sem vínculo com o reembolso (`despesasLegado`) fica como está, junto com o reembolso.
 * - Demais lançamentos (manual, depreciação, banco, transferência, cartão) não mudam.
 * Documento cujo lançamento não está nas linhas (ex.: fora do filtro) mantém o pagamento como está.
 */
export function regimeCaixa(rows: CashBasisRow[], payments: CashPayment[], controlAccountIds: string[], opcoes: OpcoesCaixa = {}): CashBasisRow[] {
  const control = new Set(controlAccountIds);
  const docRows = new Map<string, CashBasisRow[]>();
  for (const r of rows) {
    if (!DOC_SOURCES.includes(r.sourceType) || !r.documentId) continue;
    docRows.set(r.documentId, [...(docRows.get(r.documentId) ?? []), r]);
  }
  const byJournal = new Map(payments.map((p) => [p.journalId, p]));

  // Despesas reembolsáveis: lançamentos EXPENSE com linha na conta de reembolsos, menos os legados.
  const reembolsos = new Set(opcoes.contaReembolsos ? [opcoes.contaReembolsos] : []);
  const legado = new Set(opcoes.despesasLegado ?? []);
  const despesaRows = new Map<string, CashBasisRow[]>();
  for (const r of rows) {
    if (r.sourceType !== "EXPENSE" || !reembolsos.size || legado.has(r.journalId)) continue;
    despesaRows.set(r.journalId, [...(despesaRows.get(r.journalId) ?? []), r]);
  }
  for (const [j, rs] of despesaRows) if (!rs.some((x) => reembolsos.has(x.accountId))) despesaRows.delete(j);
  const pagoPor = new Map((opcoes.reembolsos ?? []).map((p) => [p.journalId, p.despesas.flatMap((d) => despesaRows.get(d) ?? [])]));

  const creditosPor = new Map<string, CreditoAplicado[]>();
  for (const c of opcoes.creditos ?? []) creditosPor.set(c.journalId, [...(creditosPor.get(c.journalId) ?? []), c]);

  const out: CashBasisRow[] = [];
  for (const r of rows) {
    if (DOC_SOURCES.includes(r.sourceType) && r.documentId && docRows.has(r.documentId)) continue;
    if (despesaRows.has(r.journalId)) continue;

    // Reembolso: a linha da conta de reembolsos vira as linhas das despesas pagas.
    const pagas = r.sourceType === "EXPENSE_PAYMENT" && reembolsos.has(r.accountId) ? pagoPor.get(r.journalId) : undefined;
    if (pagas?.length) {
      out.push(...(converter(r, pagas, reembolsos, valorDa(r)) ?? [r]));
      continue;
    }

    // Crédito do contato: a parte usada em documentos vira as linhas deles; o resto fica como está.
    const usos = control.has(r.accountId) ? creditosPor.get(r.journalId) : undefined;
    if (usos) {
      let resto = valorDa(r);
      for (const c of usos) {
        const fonte = docRows.get(c.documentId);
        const parte = Math.min(c.amount, resto);
        const linhas = fonte && parte > 0 ? converter(r, fonte, control, parte) : null;
        if (!linhas) continue;
        out.push(...linhas);
        resto -= parte;
      }
      if (resto > 0) out.push(comValor(r, resto));
      continue;
    }

    // Nota de crédito aplicada em fatura: cada lado vira as linhas do seu documento.
    const aplicado = r.sourceType === "ALLOCATION" && control.has(r.accountId) && r.documentId ? docRows.get(r.documentId) : undefined;
    if (aplicado) {
      out.push(...(converter(r, aplicado, control, valorDa(r)) ?? [r]));
      continue;
    }

    const pay = byJournal.get(r.journalId);
    const source = pay ? docRows.get(pay.documentId) : undefined;
    if (!pay || !source || !control.has(r.accountId)) {
      out.push(r);
      continue;
    }
    // Linha de controle do pagamento: vira as linhas do documento, proporcionais ao valor pago.
    out.push(...(converter(r, source, control, valorDa(r)) ?? [r]));
  }
  return out;
}

/** Regra do regime caixa, na nota de todo relatório em regime caixa (spec 13). */
export const REGRA_CAIXA =
  "Regime caixa: faturas, notas de crédito e contas a pagar entram na data do pagamento, na proporção paga. " +
  "Despesas de funcionários entram na data do reembolso. Valor quitado com crédito do contato (adiantamento ou pagamento a maior) entra na data em que o crédito foi recebido ou pago; " +
  "nota de crédito aplicada em fatura, na data da aplicação. Depreciação e lançamentos manuais não movimentam caixa e entram na data do lançamento. " +
  "Despesa no cartão corporativo entra na data da despesa.";

/** A nota do relatório e, no regime caixa, a regra depois dela. */
export function notaComRegime(nota: string | undefined, basis: string): string | undefined {
  if (basis !== "CASH") return nota;
  return nota ? `${nota} ${REGRA_CAIXA}` : REGRA_CAIXA;
}
