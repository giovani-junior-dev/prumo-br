// Categorias de rastreio: até 2 ativas, cada uma numa posição (1 ou 2). A posição diz em qual campo
// da linha a opção vai: tracking1Id (posição 1) ou tracking2Id (posição 2).
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { LIMITES } from "@/lib/limites";

export const MAX_CATEGORIAS_ATIVAS = 2;

const nomeValido = (nome: string, rotulo: string) => {
  const n = nome.trim();
  if (n.length < 2) throw new Error(`Informe o nome da ${rotulo}.`);
  if (n.length > LIMITES.nomeRastreio) throw new Error(`Nome da ${rotulo}: no máximo ${LIMITES.nomeRastreio} caracteres.`);
  return n;
};

const igual = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }) === 0;

/** Categorias ativas por posição, com as opções ativas. */
export function categoriasAtivas() {
  return prisma.trackingCategory.findMany({
    where: { active: true },
    orderBy: { position: "asc" },
    include: { options: { where: { active: true }, orderBy: { name: "asc" } } },
  });
}

/** Categorias ativas no formato dos formulários (editor de documento e lançamento manual). */
export async function categoriasParaForm() {
  return (await categoriasAtivas()).map((c) => ({ id: c.id, name: c.name, position: c.position, options: c.options.map((o) => ({ id: o.id, name: o.name })) }));
}

/** Todas as categorias (ativas primeiro) com todas as opções, para a tela de configuração. */
export function todasCategorias() {
  return prisma.trackingCategory.findMany({ orderBy: [{ active: "desc" }, { position: "asc" }, { name: "asc" }], include: { options: { orderBy: [{ active: "desc" }, { name: "asc" }] } } });
}

/** Primeira posição livre (1 ou 2), ou erro se já há 2 ativas. */
async function posicaoLivre(): Promise<number> {
  const usadas = (await prisma.trackingCategory.findMany({ where: { active: true }, select: { position: true } })).map((c) => c.position);
  if (usadas.length >= MAX_CATEGORIAS_ATIVAS) throw new Error("No máximo 2 categorias de rastreio ativas.");
  return [1, 2].find((p) => !usadas.includes(p))!;
}

export async function criarCategoria(nome: string) {
  const name = nomeValido(nome, "categoria");
  if ((await prisma.trackingCategory.findMany()).some((c) => igual(c.name, name))) throw new Error(`Já existe a categoria "${name}".`);
  const position = await posicaoLivre();
  return prisma.$transaction(async (tx) => {
    const c = await tx.trackingCategory.create({ data: { name, position, active: true } });
    await registrar(tx, { entity: "TrackingCategory", entityId: c.id, action: "CREATE", after: c });
    return c;
  });
}

export async function renomearCategoria(id: string, nome: string) {
  const name = nomeValido(nome, "categoria");
  const outras = await prisma.trackingCategory.findMany({ where: { NOT: { id } } });
  if (outras.some((c) => igual(c.name, name))) throw new Error(`Já existe a categoria "${name}".`);
  return prisma.$transaction(async (tx) => {
    const before = await tx.trackingCategory.findUniqueOrThrow({ where: { id } });
    const after = await tx.trackingCategory.update({ where: { id }, data: { name } });
    await registrar(tx, { entity: "TrackingCategory", entityId: id, action: "UPDATE", before, after });
    return after;
  });
}

/** Arquiva a categoria ativa (libera a posição) ou reativa a arquivada (se houver vaga). */
export async function alternarCategoria(id: string) {
  const c = await prisma.trackingCategory.findUniqueOrThrow({ where: { id } });
  const data = c.active ? { active: false, position: 0 } : { active: true, position: await posicaoLivre() };
  return prisma.$transaction(async (tx) => {
    const after = await tx.trackingCategory.update({ where: { id }, data });
    await registrar(tx, { entity: "TrackingCategory", entityId: id, action: c.active ? "ARCHIVE" : "UPDATE", before: c, after, summary: c.active ? "Categoria arquivada" : "Categoria ativada" });
    return after;
  });
}

export async function criarOpcao(categoryId: string, nome: string) {
  const name = nomeValido(nome, "opção");
  const cat = await prisma.trackingCategory.findUniqueOrThrow({ where: { id: categoryId }, include: { options: true } });
  const dup = cat.options.find((o) => igual(o.name, name));
  if (dup) throw new Error(`Já existe a opção "${dup.name}" nesta categoria.`);
  return prisma.$transaction(async (tx) => {
    const o = await tx.trackingOption.create({ data: { categoryId, name } });
    await registrar(tx, { entity: "TrackingOption", entityId: o.id, action: "CREATE", after: o });
    return o;
  });
}

export async function renomearOpcao(id: string, nome: string) {
  const name = nomeValido(nome, "opção");
  const o = await prisma.trackingOption.findUniqueOrThrow({ where: { id } });
  const irmas = await prisma.trackingOption.findMany({ where: { categoryId: o.categoryId, NOT: { id } } });
  const dup = irmas.find((x) => igual(x.name, name));
  if (dup) throw new Error(`Já existe a opção "${dup.name}" nesta categoria.`);
  return prisma.$transaction(async (tx) => {
    const after = await tx.trackingOption.update({ where: { id }, data: { name } });
    await registrar(tx, { entity: "TrackingOption", entityId: id, action: "UPDATE", before: o, after });
    return after;
  });
}

/** Arquiva ou reativa a opção. Linhas antigas continuam apontando para ela. */
export async function alternarOpcao(id: string) {
  const o = await prisma.trackingOption.findUniqueOrThrow({ where: { id } });
  return prisma.$transaction(async (tx) => {
    const after = await tx.trackingOption.update({ where: { id }, data: { active: !o.active } });
    await registrar(tx, { entity: "TrackingOption", entityId: id, action: o.active ? "ARCHIVE" : "UPDATE", before: o, after, summary: o.active ? "Opção arquivada" : "Opção reativada" });
    return after;
  });
}

/**
 * Migração do antigo texto livre "Centro de custo" das linhas: cada texto vira uma opção da categoria
 * "Centro de custo" (criada se faltar e houver vaga) e as linhas e o razão passam a apontar para ela.
 * Idempotente: só mexe em linhas com texto e sem opção na posição da categoria.
 */
export async function migrarCentroDeCusto(): Promise<number> {
  const linhas = await prisma.documentLine.findMany({ where: { costCenter: { not: "" } }, select: { id: true, documentId: true, costCenter: true, tracking1Id: true, tracking2Id: true, accountId: true } });
  if (!linhas.length) return 0;
  let cat = await prisma.trackingCategory.findFirst({ where: { name: "Centro de custo", active: true }, include: { options: true } });
  if (!cat) cat = { ...(await criarCategoria("Centro de custo")), options: [] };
  const campo = cat.position === 1 ? "tracking1Id" : "tracking2Id";
  const opcoes = new Map(cat.options.map((o) => [o.name.toLowerCase(), o.id]));
  let n = 0;
  for (const l of linhas) {
    if (l[campo]) continue;
    const texto = l.costCenter.trim();
    let id = opcoes.get(texto.toLowerCase());
    if (!id) {
      id = (await prisma.trackingOption.create({ data: { categoryId: cat.id, name: texto } })).id;
      opcoes.set(texto.toLowerCase(), id);
    }
    await prisma.documentLine.update({ where: { id: l.id }, data: { [campo]: id } });
    await prisma.journalLine.updateMany({ where: { documentId: l.documentId, accountId: l.accountId ?? undefined, [campo]: null }, data: { [campo]: id } });
    n++;
  }
  return n;
}
