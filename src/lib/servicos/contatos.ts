// Contatos no banco: grupos (e a migração do texto antigo), consulta da lista e mescla com histórico.
import type { PrismaClient } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { usuarioAtual } from "@/lib/contexto";
import type { ContagemMescla } from "@/lib/contabil/contatos";
import { today } from "@/lib/contabil/datas";
import { lerLista } from "@/lib/listas";
import { filtroContatos, ordenarContatos, ORDENS_CONTATOS, type LinhaContato, type Saldos } from "@/lib/contatos/filtro";
import { indiceCego } from "@/lib/cofre";
import { LIMITES, passouDoLimite } from "@/lib/limites";

type Db = PrismaClient | Tx;

// ---------- Grupos ----------

/**
 * Migração única do texto `Contact.group` para `ContactGroup`: um grupo por texto distinto (sem espaços
 * nas pontas), contatos ligados por `groupId` e o texto apagado. Rodar de novo não muda nada.
 */
export async function migrarGrupos(db: Db): Promise<{ criados: number; ligados: number }> {
  const soltos = await db.contact.findMany({ where: { group: { not: null } }, select: { id: true, group: true, groupId: true } });
  const porNome = new Map<string, string>();
  let criados = 0;
  let ligados = 0;
  for (const c of soltos) {
    const nome = (c.group ?? "").trim();
    let groupId = c.groupId;
    if (nome && !groupId) {
      groupId = porNome.get(nome) ?? null;
      if (!groupId) {
        const existente = await db.contactGroup.findUnique({ where: { name: nome } });
        groupId = existente?.id ?? (await db.contactGroup.create({ data: { name: nome } })).id;
        if (!existente) criados++;
        porNome.set(nome, groupId);
      }
      ligados++;
    }
    await db.contact.update({ where: { id: c.id }, data: { groupId, group: null } });
  }
  return { criados, ligados };
}

/** Grupo com esse nome, criado (e auditado) se ainda não existe. */
export async function garantirGrupo(tx: Tx, nome: string) {
  const name = nome.trim();
  if (name.length < 2) throw new Error("O nome do grupo precisa de pelo menos 2 letras.");
  if (name.length > LIMITES.nomeCurto) throw new Error(passouDoLimite("Nome do grupo", LIMITES.nomeCurto));
  const existente = await tx.contactGroup.findUnique({ where: { name } });
  if (existente) return existente;
  const g = await tx.contactGroup.create({ data: { name } });
  await registrar(tx, { entity: "ContactGroup", entityId: g.id, action: "CREATE", after: g });
  return g;
}

/** Grupos em ordem alfabética com o número de contatos ativos de cada um. */
export function gruposComContagem() {
  return prisma.contactGroup.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { contacts: { where: { archived: false } } } } } });
}

// ---------- Lista ----------

/** Saldo em aberto por contato (faturas e contas a pagar aprovadas; nota de crédito reduz o a receber). */
export async function saldosContatos(): Promise<Saldos> {
  const linhas = await prisma.document.groupBy({ by: ["contactId", "type"], where: { status: "AUTHORISED", type: { in: ["INVOICE", "BILL", "CREDIT_NOTE"] } }, _sum: { amountDue: true } });
  const saldos: Saldos = new Map();
  for (const l of linhas) {
    const s = saldos.get(l.contactId) ?? { receber: 0, pagar: 0 };
    const v = l._sum.amountDue ?? 0;
    if (l.type === "BILL") s.pagar += v;
    if (l.type === "INVOICE") s.receber += v;
    if (l.type === "CREDIT_NOTE") s.receber -= v;
    saldos.set(l.contactId, s);
  }
  return saldos;
}

type Params = Record<string, string | undefined>;

/** Data do último documento emitido ou pagamento de cada contato. */
export async function ultimosMovimentos(): Promise<Map<string, Date>> {
  const [docs, pagamentos] = await Promise.all([
    prisma.document.groupBy({ by: ["contactId"], _max: { issueDate: true } }),
    prisma.payment.findMany({ select: { date: true, document: { select: { contactId: true } } } }),
  ]);
  const m = new Map<string, Date>();
  const maior = (id: string, d: Date | null) => {
    const atual = m.get(id);
    if (d && (!atual || d > atual)) m.set(id, d);
  };
  for (const d of docs) maior(d.contactId, d._max.issueDate);
  for (const p of pagamentos) maior(p.document.contactId, p.date);
  return m;
}

export interface LinhaLista extends LinhaContato {
  tipos: string[];
  endereco: string;
}

/**
 * Contatos da lista com aba, busca e filtros da URL, saldos, último movimento (opcional) e ordenação.
 * Saldos e último movimento são calculados, por isso a ordenação e a página são feitas aqui, não no banco.
 */
export async function consultarContatos(sp: Params, { movimento = false } = {}) {
  const [saldos, ultimos] = await Promise.all([saldosContatos(), movimento || sp.ordem === "movimento" ? ultimosMovimentos() : new Map<string, Date>()]);
  const { filtros, where } = filtroContatos(sp, today(), saldos, indiceCego);
  const lista = lerLista(sp, { ordens: Object.keys(ORDENS_CONTATOS), padrao: "nome", dirPadrao: "asc" });
  const encontrados = await prisma.contact.findMany({ where, include: { contactGroup: { select: { name: true } } } });
  const porId = new Map(encontrados.map((c) => [c.id, c]));
  const linhas: LinhaLista[] = encontrados.map((c) => ({
    id: c.id,
    nome: c.name,
    email: c.email,
    telefone: c.phone || c.mobile,
    documento: c.document,
    grupo: c.contactGroup?.name ?? "",
    cidade: [c.billingCity, c.billingState].filter(Boolean).join(" – "),
    deve: saldos.get(c.id)?.pagar ?? 0,
    devem: saldos.get(c.id)?.receber ?? 0,
    movimento: ultimos.get(c.id) ?? null,
    tipos: [c.isCustomer && "Cliente", c.isSupplier && "Fornecedor"].filter(Boolean) as string[],
    endereco: [c.billingStreet, c.billingCity, c.billingState, c.billingZip].filter(Boolean).join(", "),
  }));
  const ordenadas = ordenarContatos(linhas, lista.ordem, lista.dir);
  return {
    filtros,
    lista,
    total: ordenadas.length,
    /** Página atual da lista. */
    linhas: ordenadas.slice(lista.skip, lista.skip + lista.take),
    /** Todos os contatos filtrados, na ordem da lista (exportação). */
    contatos: ordenadas.map((l) => porId.get(l.id)!),
  };
}

// ---------- Mescla ----------

/** Quanto do contato `id` muda de dono numa mescla. */
export async function contarMescla(id: string, db: Db = prisma): Promise<ContagemMescla> {
  const [documentos, lancamentos, notas, projetos, anexos] = await Promise.all([
    db.document.count({ where: { contactId: id } }),
    db.journalLine.count({ where: { contactId: id } }),
    db.note.count({ where: { contactId: id } }),
    db.project.count({ where: { contactId: id } }),
    db.attachment.count({ where: { ownerType: "Contact", ownerId: id } }),
  ]);
  return { documentos, lancamentos, notas, projetos, anexos };
}

/**
 * Mescla `mesclarId` em `manterId`: documentos, linhas do razão, notas, projetos e anexos passam para
 * quem fica; o mesclado fica arquivado com a nota "Mesclado em <nome>". Uma transação, com auditoria.
 */
export async function mesclarContatos(manterId: string, mesclarId: string) {
  if (!manterId || !mesclarId) throw new Error("Escolha os dois contatos.");
  if (manterId === mesclarId) throw new Error("Escolha dois contatos diferentes.");
  return prisma.$transaction(async (tx) => {
    const manter = await tx.contact.findUniqueOrThrow({ where: { id: manterId } });
    const mesclar = await tx.contact.findUniqueOrThrow({ where: { id: mesclarId } });
    const contagem = await contarMescla(mesclar.id, tx);
    const de = { contactId: mesclar.id };
    const para = { contactId: manter.id };
    await tx.document.updateMany({ where: de, data: para });
    await tx.journalLine.updateMany({ where: de, data: para });
    await tx.project.updateMany({ where: de, data: para });
    await tx.note.updateMany({ where: de, data: para });
    await tx.attachment.updateMany({ where: { ownerType: "Contact", ownerId: mesclar.id }, data: { ownerId: manter.id } });
    const manterDepois = await tx.contact.update({
      where: { id: manter.id },
      data: { isCustomer: manter.isCustomer || mesclar.isCustomer, isSupplier: manter.isSupplier || mesclar.isSupplier },
    });
    await tx.note.create({ data: { contactId: mesclar.id, userName: usuarioAtual().userName, text: `Mesclado em ${manter.name}` } });
    const mesclarDepois = await tx.contact.update({ where: { id: mesclar.id }, data: { archived: true } });
    await registrar(tx, { entity: "Contact", entityId: mesclar.id, action: "ARCHIVE", before: mesclar, after: mesclarDepois, summary: `Mesclado em ${manter.name}` });
    await registrar(tx, {
      entity: "Contact",
      entityId: manter.id,
      action: "UPDATE",
      before: manter,
      after: manterDepois,
      summary: `Recebeu ${mesclar.name}: ${contagem.documentos} documento(s), ${contagem.lancamentos} linha(s) do razão, ${contagem.notas} nota(s), ${contagem.projetos} projeto(s), ${contagem.anexos} anexo(s)`,
    });
    return { manter: manterDepois, mesclar: mesclarDepois, contagem };
  });
}
