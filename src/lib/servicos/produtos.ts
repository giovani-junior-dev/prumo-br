// Produtos e serviços: categorias, consulta da lista (filtro, ordem, página) e importação por CSV.
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { lerLista, orderByDe } from "@/lib/listas";
import { today } from "@/lib/contabil/datas";
import type { CampoCsv } from "@/lib/importar/csv";
import type { ConfigImportacao } from "@/lib/importar/servidor";
import { registrarMovimento } from "./estoque";
import { LIMITES, busca, lim } from "@/lib/limites";

// ---------- Categorias ----------

const nomeCategoria = (s: string) => z.string().trim().min(2, "Informe o nome da categoria.").max(...lim("nomeCurto", "Nome")).parse(s);

async function nomeLivre(tx: Tx, name: string, exceto?: string) {
  const dup = await tx.itemCategory.findFirst({ where: { name, NOT: exceto ? { id: exceto } : undefined } });
  if (dup) throw new Error(`Já existe a categoria ${name}.`);
}

export async function criarCategoria(nome: string) {
  const name = nomeCategoria(nome);
  return prisma.$transaction(async (tx) => {
    await nomeLivre(tx, name);
    const c = await tx.itemCategory.create({ data: { name } });
    await registrar(tx, { entity: "ItemCategory", entityId: c.id, action: "CREATE", after: c });
    return c;
  });
}

export async function renomearCategoria(id: string, nome: string) {
  const name = nomeCategoria(nome);
  return prisma.$transaction(async (tx) => {
    const before = await tx.itemCategory.findUniqueOrThrow({ where: { id } });
    await nomeLivre(tx, name, id);
    const after = await tx.itemCategory.update({ where: { id }, data: { name } });
    await registrar(tx, { entity: "ItemCategory", entityId: id, action: "UPDATE", before, after });
    return after;
  });
}

/** Exclui a categoria; os itens dela ficam sem categoria. */
export async function excluirCategoria(id: string) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.itemCategory.findUniqueOrThrow({ where: { id } });
    const itens = await tx.item.updateMany({ where: { categoryId: id }, data: { categoryId: null } });
    await tx.itemCategory.delete({ where: { id } });
    await registrar(tx, { entity: "ItemCategory", entityId: id, action: "DELETE", before, summary: `Categoria ${before.name} excluída; ${itens.count} item(ns) sem categoria` });
    return itens.count;
  });
}

/** Ação em massa: move os itens para a categoria (null tira a categoria), com auditoria por item. */
export async function moverParaCategoria(ids: string[], categoryId: string | null) {
  return prisma.$transaction(async (tx) => {
    const cat = categoryId ? await tx.itemCategory.findUniqueOrThrow({ where: { id: categoryId } }) : null;
    for (const id of ids) {
      const before = await tx.item.findUniqueOrThrow({ where: { id } });
      const after = await tx.item.update({ where: { id }, data: { categoryId } });
      await registrar(tx, { entity: "Item", entityId: id, action: "UPDATE", before, after, summary: cat ? `Movido para a categoria ${cat.name}` : "Categoria removida" });
    }
    return cat;
  });
}

// ---------- Lista ----------

export const ORDENS_PRODUTOS = { codigo: "code", nome: "name", custo: "costPrice", venda: "salePrice", quantidade: "quantityOnHand", categoria: "category.name" } as const;

type Params = Record<string, string | string[] | undefined>;
const um = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").trim();

/** Lista de produtos com status, busca, categoria (?categoria=<id> ou "sem"), ordem e página. */
export async function consultarProdutos(sp: Params) {
  const status = um(sp.status) || "ativos";
  const q = busca(sp.q);
  const categoria = um(sp.categoria);
  const lista = lerLista(sp, { ordens: Object.keys(ORDENS_PRODUTOS), padrao: "codigo", dirPadrao: "asc" });
  const where = {
    ...(status === "ativos" ? { active: true } : status === "inativos" ? { active: false } : {}),
    ...(q ? { OR: [{ code: { contains: q } }, { name: { contains: q } }] } : {}),
    ...(categoria === "sem" ? { categoryId: null } : categoria ? { categoryId: categoria } : {}),
  };
  const [itens, total] = await Promise.all([
    prisma.item.findMany({ where, include: { category: true }, orderBy: orderByDe(ORDENS_PRODUTOS, lista.ordem, lista.dir), skip: lista.skip, take: lista.take }),
    prisma.item.count({ where }),
  ]);
  return { status, q, categoria, lista, itens, total };
}

// ---------- Importação ----------

export interface LinhaProduto {
  codigo: string;
  nome: string;
  descricao: string;
  categoria: string;
  preco_custo: number | null;
  preco_venda: number | null;
  conta_venda: string;
  conta_compra: string;
  aliquota: string;
  rastreado: string;
  quantidade_inicial: number | null;
}

export const CAMPOS_PRODUTO: (CampoCsv & { rotulo: string })[] = [
  { chave: "codigo", rotulo: "Código", apelidos: ["código", "sku"], obrigatorio: true, limite: LIMITES.codigo },
  { chave: "nome", rotulo: "Nome", obrigatorio: true, limite: LIMITES.nome },
  { chave: "descricao", rotulo: "Descrição", apelidos: ["descrição"], limite: LIMITES.descricao },
  { chave: "categoria", rotulo: "Categoria", limite: LIMITES.nomeCurto },
  { chave: "preco_custo", rotulo: "Preço de custo", apelidos: ["preço de custo", "preco de custo", "custo"], tipo: "dinheiro" },
  { chave: "preco_venda", rotulo: "Preço de venda", apelidos: ["preço de venda", "preco de venda", "venda", "preço"], tipo: "dinheiro" },
  { chave: "conta_venda", rotulo: "Conta de venda", apelidos: ["conta de venda", "conta de receita"], limite: LIMITES.nome },
  { chave: "conta_compra", rotulo: "Conta de compra", apelidos: ["conta de compra"], limite: LIMITES.nome },
  { chave: "aliquota", rotulo: "Alíquota", apelidos: ["alíquota", "imposto"], limite: LIMITES.nome },
  { chave: "rastreado", rotulo: "Rastreado", apelidos: ["controlar estoque", "controle de estoque"], limite: LIMITES.nome },
  { chave: "quantidade_inicial", rotulo: "Quantidade inicial", apelidos: ["quantidade inicial", "quantidade", "estoque inicial"], tipo: "numero" },
];

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** sim/não do arquivo; vazio devolve null (na atualização, mantém o que o item já tem). */
export function simNao(s: string): boolean | null | undefined {
  const v = semAcento(s);
  if (!v) return null;
  if (["sim", "s", "true", "1", "x"].includes(v)) return true;
  if (["nao", "n", "false", "0"].includes(v)) return false;
  return undefined;
}

/**
 * Configuração da importação de produtos. O código é a chave: existe, atualiza (campo vazio mantém o valor);
 * não existe, cria. Categoria que falta é criada. Quantidade inicial só vale para item novo com controle
 * de estoque e entra como movimento "Saldo inicial".
 */
export async function configImportacaoProdutos(): Promise<ConfigImportacao<LinhaProduto>> {
  const [contas, aliquotas, existentes] = await Promise.all([
    prisma.account.findMany({ where: { archived: false }, select: { id: true, code: true } }),
    prisma.taxRate.findMany({ where: { archived: false }, select: { id: true, name: true } }),
    prisma.item.findMany({ select: { code: true } }),
  ]);
  const conta = new Map(contas.map((c) => [c.code, c.id]));
  const aliquota = new Map(aliquotas.map((t) => [semAcento(t.name), t.id]));
  const jaExiste = new Set(existentes.map((i) => i.code));
  const codigo = (s: string) => s.trim().toUpperCase();

  return {
    campos: CAMPOS_PRODUTO,
    validar: (l, _linha, anteriores) => {
      const erros: { campo: string; mensagem: string }[] = [];
      if (anteriores.some((a) => codigo(a.codigo) === codigo(l.codigo))) erros.push({ campo: "codigo", mensagem: `Código ${codigo(l.codigo)} repetido no arquivo.` });
      if (l.conta_venda && !conta.has(l.conta_venda)) erros.push({ campo: "conta_venda", mensagem: `Conta ${l.conta_venda} não existe no plano de contas.` });
      if (l.conta_compra && !conta.has(l.conta_compra)) erros.push({ campo: "conta_compra", mensagem: `Conta ${l.conta_compra} não existe no plano de contas.` });
      if (l.aliquota && !aliquota.has(semAcento(l.aliquota))) erros.push({ campo: "aliquota", mensagem: `Alíquota ${l.aliquota} não encontrada.` });
      const rastreado = simNao(l.rastreado);
      if (rastreado === undefined) erros.push({ campo: "rastreado", mensagem: `Use sim ou não: ${l.rastreado}.` });
      if (l.quantidade_inicial !== null) {
        if (l.quantidade_inicial < 0) erros.push({ campo: "quantidade_inicial", mensagem: "Quantidade inicial não pode ser negativa." });
        if (!jaExiste.has(codigo(l.codigo)) && rastreado !== true && l.quantidade_inicial > 0)
          erros.push({ campo: "quantidade_inicial", mensagem: "Quantidade inicial só vale para item com controle de estoque (rastreado = sim)." });
      }
      return erros;
    },
    gravar: async (tx, linhas) => {
      const categorias = new Map((await tx.itemCategory.findMany()).map((c) => [semAcento(c.name), c.id]));
      const categoriaId = async (nome: string) => {
        const k = semAcento(nome);
        if (!categorias.has(k)) categorias.set(k, (await tx.itemCategory.create({ data: { name: nome.trim() } })).id);
        return categorias.get(k)!;
      };
      let criados = 0;
      let atualizados = 0;
      let ignorada = 0;
      for (const l of linhas) {
        const code = codigo(l.codigo);
        const rastreado = simNao(l.rastreado);
        const dados = {
          name: l.nome,
          ...(l.descricao ? { description: l.descricao } : {}),
          ...(l.categoria ? { categoryId: await categoriaId(l.categoria) } : {}),
          ...(l.preco_custo !== null ? { costPrice: l.preco_custo } : {}),
          ...(l.preco_venda !== null ? { salePrice: l.preco_venda } : {}),
          ...(l.conta_venda ? { salesAccountId: conta.get(l.conta_venda) } : {}),
          ...(l.conta_compra ? { purchaseAccountId: conta.get(l.conta_compra) } : {}),
          ...(l.aliquota ? { taxRateId: aliquota.get(semAcento(l.aliquota)) } : {}),
          ...(rastreado !== null && rastreado !== undefined ? { tracked: rastreado } : {}),
        };
        const before = await tx.item.findUnique({ where: { code } });
        if (before) {
          const after = await tx.item.update({ where: { id: before.id }, data: dados });
          await registrar(tx, { entity: "Item", entityId: after.id, action: "UPDATE", before, after, summary: "Atualizado pela importação" });
          atualizados++;
          if (l.quantidade_inicial) ignorada++;
          continue;
        }
        const novo = await tx.item.create({ data: { code, description: l.descricao || l.nome, ...dados } });
        if (l.quantidade_inicial) {
          await registrarMovimento(tx, { itemId: novo.id, date: today(), quantity: l.quantidade_inicial, unitCost: novo.costPrice ?? 0, sourceType: "OPENING", note: "Saldo inicial (importação)" });
        }
        await registrar(tx, { entity: "Item", entityId: novo.id, action: "CREATE", after: await tx.item.findUniqueOrThrow({ where: { id: novo.id } }), summary: "Criado pela importação" });
        criados++;
      }
      const partes = [`${criados} item(ns) criado(s)`, `${atualizados} atualizado(s)`];
      if (ignorada) partes.push(`quantidade inicial ignorada em ${ignorada} item(ns) já cadastrado(s) (use o ajuste de estoque)`);
      return `Importação concluída: ${partes.join(", ")}.`;
    },
  };
}
