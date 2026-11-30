"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { acao } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { contactSchema } from "@/lib/validacao/contato";
import { garantirGrupo } from "@/lib/servicos/contatos";
import { normalizarChavePix, tipoDocumento, TIPOS_CONTA_BANCARIA, validarChavePix } from "@/lib/contabil/contatos";
import { parseDate, today } from "@/lib/contabil/datas";
import { municipioValido } from "@/lib/fiscal/ibge";
import { registrarMovimento } from "@/lib/servicos/estoque";
import { lim } from "@/lib/limites";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Campos fiscais da reforma (spec fiscal-reforma): formatos recusados com a mensagem exata. */
function dadosFiscais(fd: FormData) {
  const ncm = str(fd, "ncm");
  const nbs = str(fd, "nbs");
  const cstIbsCbs = str(fd, "cstIbsCbs");
  const cClassTrib = str(fd, "cClassTrib");
  const cAtivSN = str(fd, "cAtivSN");
  if (ncm && !/^\d{8}$/.test(ncm)) throw new Error("NCM deve ter 8 dígitos.");
  if (nbs && !/^\d{9}$/.test(nbs)) throw new Error("NBS deve ter 9 dígitos.");
  if (cstIbsCbs && !/^\d{3}$/.test(cstIbsCbs)) throw new Error("CST deve ter 3 dígitos.");
  if (cClassTrib && !/^\d{6}$/.test(cClassTrib)) throw new Error("cClassTrib deve ter 6 dígitos.");
  if (cAtivSN && !/^\d{2}$/.test(cAtivSN)) throw new Error("Atividade do Simples deve ter 2 dígitos.");
  return { ncm, nbs, cstIbsCbs, cClassTrib, cAtivSN };
}

/** Município IBGE (7 dígitos com prefixo de UF conhecido); vazio é aceito. */
function municipioDoForm(fd: FormData) {
  const municipioIbge = str(fd, "municipioIbge");
  if (municipioIbge && !municipioValido(municipioIbge)) throw new Error("Município IBGE inválido (7 dígitos).");
  return municipioIbge;
}
const optMoney = (fd: FormData, k: string) => {
  const v = str(fd, k);
  if (!v) return null;
  const c = parseBRL(v);
  if (c === null) throw new Error(`Valor inválido em "${k === "costPrice" ? "preço de custo" : "preço de venda"}".`);
  return c;
};

// ---------- Produtos e serviços ----------
export const salvarItem = acao("ESCRITA", async (fd) => {
  const id = str(fd, "id");
  const data = {
    code: z.string().min(1, "Informe o código.").max(...lim("codigo", "Código")).parse(str(fd, "code")).toUpperCase(),
    name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome.").parse(str(fd, "name")),
    description: str(fd, "description"),
    costPrice: optMoney(fd, "costPrice"),
    salePrice: optMoney(fd, "salePrice"),
    tracked: fd.get("tracked") === "on",
    salesAccountId: str(fd, "salesAccountId") || null,
    purchaseAccountId: str(fd, "purchaseAccountId") || null,
    taxRateId: str(fd, "taxRateId") || null,
    categoryId: str(fd, "categoryId") || null,
    ...dadosFiscais(fd),
  };
  const dup = await prisma.item.findFirst({ where: { code: data.code, NOT: id ? { id } : undefined } });
  if (dup) return { error: `Já existe um item com o código ${data.code}.` };
  // Quantidade só na criação, como movimento "Saldo inicial"; depois, só por documento ou ajuste de estoque.
  const inicial = id ? 0 : Number(str(fd, "quantityOnHand").replace(",", ".")) || 0;
  if (inicial < 0) return { error: "Quantidade inicial não pode ser negativa." };
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.item.findUniqueOrThrow({ where: { id } }) : null;
    let after = before ? await tx.item.update({ where: { id }, data }) : await tx.item.create({ data });
    if (!before && data.tracked && inicial > 0) {
      await registrarMovimento(tx, { itemId: after.id, date: today(), quantity: inicial, unitCost: data.costPrice ?? 0, sourceType: "OPENING", note: "Saldo inicial" });
      after = await tx.item.findUniqueOrThrow({ where: { id: after.id } });
    }
    await registrar(tx, { entity: "Item", entityId: after.id, action: before ? "UPDATE" : "CREATE", before, after });
  });
  revalidatePath("/vendas/produtos");
  redirect("/vendas/produtos");
});

export const alternarItem = acao("ESCRITA", async (fd) => {
  const it = await prisma.item.findUniqueOrThrow({ where: { id: str(fd, "id") } });
  await prisma.$transaction(async (tx) => {
  const after = await tx.item.update({ where: { id: it.id }, data: { active: !it.active } });
  await registrar(tx, { entity: "Item", entityId: it.id, action: "UPDATE", before: it, after, summary: it.active ? "Item inativado" : "Item reativado" });
  });
  revalidatePath("/vendas/produtos");
  return { ok: it.active ? "Item inativado." : "Item reativado." };
});

// ---------- Contatos ----------

export const salvarContato = acao("ESCRITA", async (fd) => {
  let id = str(fd, "id");
  const base = contactSchema.parse({ name: str(fd, "name"), email: str(fd, "email") });
  const terms = str(fd, "paymentTerms");
  const data = {
    ...base,
    isCustomer: fd.get("isCustomer") === "on",
    isSupplier: fd.get("isSupplier") === "on",
    receivesEmail: fd.get("receivesEmail") === "on",
    remindersOff: fd.get("remindersOff") === "on", // spec 05 [V09]
    document: str(fd, "document"),
    phone: str(fd, "phone"),
    mobile: str(fd, "mobile"),
    fax: str(fd, "fax"),
    website: str(fd, "website"),
    personFirstName: str(fd, "personFirstName"),
    personLastName: str(fd, "personLastName"),
    billingAttn: str(fd, "billingAttn"),
    billingStreet: str(fd, "billingStreet"),
    billingCity: str(fd, "billingCity"),
    billingState: str(fd, "billingState"),
    billingZip: str(fd, "billingZip"),
    deliveryAttn: str(fd, "deliveryAttn"),
    deliveryStreet: str(fd, "deliveryStreet"),
    deliveryCity: str(fd, "deliveryCity"),
    deliveryState: str(fd, "deliveryState"),
    deliveryZip: str(fd, "deliveryZip"),
    paymentTerms: terms ? z.coerce.number().int().min(0).max(365).parse(terms) : null,
    creditLimit: optMoney(fd, "creditLimit"),
    municipioIbge: municipioDoForm(fd),
    ...dadosBancarios(fd),
  };
  if (!data.isCustomer && !data.isSupplier) data.isCustomer = true;
  id = await prisma.$transaction(async (tx) => {
    const before = id ? await tx.contact.findUniqueOrThrow({ where: { id } }) : null;
    // Documento antigo fora do padrão não impede editar o resto; documento novo ou alterado é conferido.
    if (data.document && data.document !== before?.document && !tipoDocumento(data.document)) throw new Error("CPF/CNPJ inválido.");
    const groupId = await grupoDoForm(tx, fd);
    const after = before ? await tx.contact.update({ where: { id: before.id }, data: { ...data, groupId } }) : await tx.contact.create({ data: { ...data, groupId } });
    await registrar(tx, { entity: "Contact", entityId: after.id, action: before ? "UPDATE" : "CREATE", before, after });
    return after.id;
  });
  revalidatePath("/contatos");
  redirect(`/contatos/${id}?aba=dados`);
});

/** Dados bancários, chave Pix e débito automático do formulário, validados. */
function dadosBancarios(fd: FormData) {
  const bankCode = str(fd, "bankCode");
  if (bankCode && !/^\d{3}$/.test(bankCode)) throw new Error("Código do banco com 3 dígitos (ex.: 001, 341).");
  const bankAccountType = str(fd, "bankAccountType").toUpperCase();
  if (bankAccountType && !(bankAccountType in TIPOS_CONTA_BANCARIA)) throw new Error("Tipo de conta: corrente (CC) ou poupança (CP).");
  const pixKeyType = str(fd, "pixKeyType");
  const pixKey = str(fd, "pixKey");
  if (pixKeyType || pixKey) {
    const erro = validarChavePix(pixKeyType, pixKey);
    if (erro) throw new Error(erro);
  }
  const directDebitAuthorized = fd.get("directDebitAuthorized") === "on";
  return {
    bankCode,
    bankAgency: str(fd, "bankAgency"),
    bankAccount: str(fd, "bankAccount"),
    bankAccountType,
    pixKeyType: pixKey ? pixKeyType : "",
    pixKey: pixKey ? normalizarChavePix(pixKeyType, pixKey) : "",
    directDebitAuthorized,
    directDebitDate: directDebitAuthorized ? (parseDate(str(fd, "directDebitDate")) ?? today()) : null,
  };
}

/** Grupo escolhido no formulário: `groupId` existente, ou `groupId=novo` com o nome em `novoGrupo`. */
async function grupoDoForm(tx: Tx, fd: FormData): Promise<string | null> {
  const groupId = str(fd, "groupId");
  if (groupId === "novo") return (await garantirGrupo(tx, str(fd, "novoGrupo"))).id;
  if (!groupId) return null;
  const g = await tx.contactGroup.findUnique({ where: { id: groupId } });
  if (!g) throw new Error("Grupo não encontrado.");
  return g.id;
}

/** Alteração em lote de contatos, com uma linha de auditoria por contato. */
async function emLote(ids: string[], data: { archived?: boolean; groupId?: string }, action: "UPDATE" | "ARCHIVE", summary: string) {
  await prisma.$transaction(async (tx) => {
    for (const id of ids) {
      const before = await tx.contact.findUniqueOrThrow({ where: { id } });
      const after = await tx.contact.update({ where: { id }, data });
      await registrar(tx, { entity: "Contact", entityId: id, action, before, after, summary });
    }
  });
}

export const acaoContatos = acao("ESCRITA", async (fd) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  const op = str(fd, "op");
  if (!ids.length) return { error: "Selecione pelo menos um contato." };
  if (op === "arquivar") {
    await emLote(ids, { archived: true }, "ARCHIVE", "Contato arquivado");
    revalidatePath("/contatos");
    return { ok: `${ids.length} contato(s) arquivado(s).` };
  }
  if (op === "restaurar") {
    await emLote(ids, { archived: false }, "UPDATE", "Contato restaurado");
    revalidatePath("/contatos");
    return { ok: `${ids.length} contato(s) restaurado(s).` };
  }
  if (op === "grupo") {
    if (!str(fd, "groupId") || (str(fd, "groupId") === "novo" && !str(fd, "novoGrupo"))) return { error: "Escolha o grupo ou digite o nome de um novo." };
    const grupo = await prisma.$transaction(async (tx) => tx.contactGroup.findUniqueOrThrow({ where: { id: (await grupoDoForm(tx, fd))! } }));
    await emLote(ids, { groupId: grupo.id }, "UPDATE", `Grupo ${grupo.name}`);
    revalidatePath("/contatos", "layout");
    return { ok: `${ids.length} contato(s) no grupo ${grupo.name}.` };
  }
  if (op === "mesclar") {
    if (ids.length !== 2) return { error: "Para mesclar, selecione exatamente dois contatos." };
    // A mescla acontece na prévia, que mostra o que muda antes de confirmar (spec 04).
    redirect(`/contatos/mesclar?manter=${encodeURIComponent(ids[0])}&mesclar=${encodeURIComponent(ids[1])}`);
  }
  return { error: "Operação desconhecida." };
});

export const notaContato = acao("ESCRITA", async (fd, u) => {
  const text = z.string().max(...lim("observacao", "Texto")).min(1, "Escreva a nota.").parse(str(fd, "text"));
  await prisma.note.create({ data: { contactId: str(fd, "id"), userName: u.name, text } });
  revalidatePath(`/contatos/${str(fd, "id")}`);
  return { ok: "Nota adicionada." };
});
