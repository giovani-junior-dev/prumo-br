// Painel configurável: preferência de cada usuário em UserPreference (spec 12, I10/X24).
import { prisma } from "@/lib/db";
import { bankAccountsForSelect } from "@/lib/consultas";
import { aplicarOperacao, catalogo, lerPreferencia, montarPainel, periodoDoOrcamento, resumoOrcamento, type CartaoDef, type ItemPainel, type OperacaoPainel } from "@/lib/painel/cartoes";
import { pickBudget, reportOrcamentoVariacao } from "@/lib/servicos/relatorios/orcamento";

export const CHAVE_PAINEL = "painel:cartoes";

export type CartaoDoPainel = ItemPainel & { titulo: string };

/** Catálogo de hoje (contas bancárias ativas + fixos) e o painel do usuário montado sobre ele. */
export async function painelDoUsuario(userId: string): Promise<{ catalogo: CartaoDef[]; itens: CartaoDoPainel[] }> {
  const [bancos, pref] = await Promise.all([bankAccountsForSelect(), prisma.userPreference.findUnique({ where: { userId_key: { userId, key: CHAVE_PAINEL } } })]);
  const cat = catalogo(bancos.map((b) => ({ id: b.id, nome: b.name })));
  const titulo = new Map(cat.map((c) => [c.id, c.titulo]));
  const itens = montarPainel(cat, lerPreferencia(pref?.value)).map((i) => ({ ...i, titulo: titulo.get(i.id)! }));
  return { catalogo: cat, itens };
}

/** Aplica a operação e grava o painel inteiro (ordem e visibilidade). */
export async function alterarPainel(userId: string, op: OperacaoPainel, id: string): Promise<void> {
  const { itens } = await painelDoUsuario(userId);
  const novo = aplicarOperacao(itens, op, id);
  const value = JSON.stringify(novo.map(({ id, visivel }) => ({ id, visivel })));
  await prisma.userPreference.upsert({ where: { userId_key: { userId, key: CHAVE_PAINEL } }, create: { userId, key: CHAVE_PAINEL, value }, update: { value } });
}

/** Volta ao padrão apagando a preferência. */
export async function restaurarPainel(userId: string): Promise<void> {
  await prisma.userPreference.deleteMany({ where: { userId, key: CHAVE_PAINEL } });
}

export type OrcamentoDoPainel = { nome: string; ano: number; rotulo: string; linhas: { secao: string; orcado: number; realizado: number }[] };

/** Cartão Orçamento × realizado: o orçamento que a variação da spec 11 escolhe, com o período pelo ano dele. */
export async function orcamentoDoPainel(hoje: Date): Promise<OrcamentoDoPainel | null> {
  const b = await pickBudget(undefined);
  if (!b) return null;
  const { mes, rotulo } = periodoDoOrcamento(b.year, hoje);
  const r = await reportOrcamentoVariacao({ orcamento: b.id, mes: String(mes) });
  return { nome: b.name, ano: b.year, rotulo, linhas: resumoOrcamento(r.rows) };
}
