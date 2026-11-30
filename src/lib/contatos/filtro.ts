// Filtro da lista de contatos (abas, busca e filtros da lista inteligente). A lista, a exportação CSV
// e as listas salvas (SavedView com list "contatos") usam o mesmo where. Funções puras.
import type { Prisma } from "@prisma/client";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { addDays } from "@/lib/contabil/datas";
import { busca } from "@/lib/limites";

export const LISTA_CONTATOS = "contatos";

/**
 * CPF/CNPJ só com dígitos e pontuação (11 ou 14 dígitos). Puro (sem node:crypto): este módulo vai
 * para o bundle do navegador (tabela do cliente). O índice cego é calculado no servidor (serviço).
 */
export function digitosDeDocumento(q: string): string | null {
  const s = String(q ?? "").trim();
  if (!s || /[^\d.\-/ ]/.test(s)) return null;
  const digitos = s.replace(/\D/g, "");
  return digitos.length === 11 || digitos.length === 14 ? digitos : null;
}

export const ABAS_CONTATOS: { key: string; label: string; where: Prisma.ContactWhereInput }[] = [
  { key: "todos", label: "Todos", where: { archived: false } },
  { key: "clientes", label: "Clientes", where: { archived: false, isCustomer: true } },
  { key: "fornecedores", label: "Fornecedores", where: { archived: false, isSupplier: true } },
  { key: "arquivados", label: "Arquivados", where: { archived: true } },
];

export const TIPOS_CONTATO: Record<string, string> = { cliente: "Clientes", fornecedor: "Fornecedores", ambos: "Clientes e fornecedores" };

/** Chaves da URL que são filtro da lista inteligente (além de aba e busca). */
export const CHAVES_FILTRO = ["tipo", "grupo", "receber", "pagar", "vencidos", "parado", "cidade", "uf"] as const;

type Params = Record<string, string | undefined>;

/** Saldo em aberto por contato, em centavos: quanto ele deve à empresa e quanto a empresa deve a ele. */
export type Saldos = Map<string, { receber: number; pagar: number }>;

export interface FiltrosContatos {
  aba: (typeof ABAS_CONTATOS)[number];
  q: string;
  tipo: string;
  grupo: string;
  receberMin: number | null;
  pagarMin: number | null;
  vencidos: boolean;
  paradoDias: number | null;
  cidade: string;
  uf: string;
}

/** Lê os filtros da URL; valor inválido é ignorado. */
export function lerFiltrosContatos(sp: Params): FiltrosContatos {
  const t = (k: string) => busca(sp[k]); // spec 14 (F6): texto da URL cortado no limite da busca
  const dinheiro = (k: string) => {
    const c = t(k) ? parseBRL(t(k)) : null;
    return c !== null && c >= 0 ? c : null;
  };
  const dias = Number.parseInt(t("parado"), 10);
  return {
    aba: ABAS_CONTATOS.find((a) => a.key === sp.aba) ?? ABAS_CONTATOS[0],
    q: busca(sp.q),
    tipo: t("tipo") in TIPOS_CONTATO ? t("tipo") : "",
    grupo: t("grupo"),
    receberMin: dinheiro("receber"),
    pagarMin: dinheiro("pagar"),
    vencidos: t("vencidos") === "1",
    paradoDias: Number.isFinite(dias) && dias > 0 ? dias : null,
    cidade: t("cidade"),
    uf: t("uf").toUpperCase().slice(0, 2),
  };
}

/** Quantos filtros da lista inteligente estão ligados (para o resumo "N filtros"). */
export function filtrosAtivos(f: FiltrosContatos): number {
  return [f.tipo, f.grupo, f.receberMin !== null, f.pagarMin !== null, f.vencidos, f.paradoDias !== null, f.cidade, f.uf].filter(Boolean).length;
}

/**
 * where do Prisma para a lista de contatos. Saldo a receber/pagar maior que um valor é calculado
 * fora do banco (soma dos documentos em aberto) e entra como lista de ids.
 */
export function filtroContatos(sp: Params, hoje: Date, saldos: Saldos, hashDocumento?: (digitos: string) => string) {
  const f = lerFiltrosContatos(sp);
  const and: Prisma.ContactWhereInput[] = [f.aba.where];
  if (f.q) {
    // CPF/CNPJ completo (11 ou 14 dígitos) acha pelo índice cego, calculado no servidor; busca parcial não existe.
    const digitos = digitosDeDocumento(f.q);
    if (digitos && hashDocumento) and.push({ documentHash: hashDocumento(digitos) });
    else and.push({ OR: [{ name: { contains: f.q } }, { email: { contains: f.q } }] });
  }
  if (f.tipo === "cliente") and.push({ isCustomer: true });
  if (f.tipo === "fornecedor") and.push({ isSupplier: true });
  if (f.tipo === "ambos") and.push({ isCustomer: true, isSupplier: true });
  if (f.grupo) and.push({ groupId: f.grupo === "sem" ? null : f.grupo });
  if (f.receberMin !== null || f.pagarMin !== null) {
    const ids = [...saldos].filter(([, s]) => (f.receberMin === null || s.receber > f.receberMin) && (f.pagarMin === null || s.pagar > f.pagarMin)).map(([id]) => id);
    and.push({ id: { in: ids } });
  }
  if (f.vencidos) and.push({ documents: { some: { type: { in: ["INVOICE", "BILL"] }, status: "AUTHORISED", amountDue: { gt: 0 }, dueDate: { lt: hoje } } } });
  if (f.paradoDias !== null) {
    const desde = addDays(hoje, -f.paradoDias);
    and.push({ documents: { none: { OR: [{ issueDate: { gte: desde } }, { payments: { some: { date: { gte: desde } } } }] } } });
  }
  if (f.cidade) and.push({ billingCity: { contains: f.cidade } });
  if (f.uf) and.push({ billingState: f.uf });
  return { filtros: f, where: { AND: and } };
}

// ---------- Colunas e ordenação ----------

export const COLUNAS_CONTATOS = [
  { chave: "email", rotulo: "E-mail" },
  { chave: "telefone", rotulo: "Telefone" },
  { chave: "documento", rotulo: "CPF/CNPJ" },
  { chave: "grupo", rotulo: "Grupo" },
  { chave: "cidade", rotulo: "Cidade" },
  { chave: "deve", rotulo: "Você deve" },
  { chave: "devem", rotulo: "Devem a você" },
  { chave: "movimento", rotulo: "Último movimento" },
] as const;

export type ColunaContato = (typeof COLUNAS_CONTATOS)[number]["chave"];
export const COLUNAS_PADRAO: ColunaContato[] = ["deve", "devem"];

export interface LinhaContato {
  id: string;
  nome: string;
  email: string;
  telefone: string;
  documento: string;
  grupo: string;
  cidade: string;
  deve: number;
  devem: number;
  movimento: Date | null;
}

/** Chave de ordenação aceita na URL (?ordem=) → campo da linha. */
export const ORDENS_CONTATOS: Record<string, keyof LinhaContato> = {
  nome: "nome",
  email: "email",
  telefone: "telefone",
  documento: "documento",
  grupo: "grupo",
  cidade: "cidade",
  deve: "deve",
  devem: "devem",
  movimento: "movimento",
};

/** Ordena as linhas; vazio fica sempre no fim e o nome desempata. */
export function ordenarContatos<T extends LinhaContato>(linhas: T[], ordem: string, dir: "asc" | "desc"): T[] {
  const campo = ORDENS_CONTATOS[ordem] ?? "nome";
  const vazio = (v: unknown) => v === null || v === "" || v === undefined;
  const sinal = dir === "asc" ? 1 : -1;
  const valor = (v: unknown) => (v instanceof Date ? v.getTime() : v);
  return [...linhas].sort((a, b) => {
    const x = valor(a[campo]);
    const y = valor(b[campo]);
    if (vazio(x) !== vazio(y)) return vazio(x) ? 1 : -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "pt-BR", { sensitivity: "base" });
    return c !== 0 ? c * sinal : a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" });
  });
}
