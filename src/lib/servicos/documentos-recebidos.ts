// Caixa de documentos (spec 08): arquivos que ainda não viraram lançamento.
// Fica em cima de Attachment: status INBOX (folder vazio = caixa de entrada; com nome = pasta),
// ARCHIVED (arquivados) e ATTACHED quando o arquivo passa para um registro.
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { salvarAnexo, salvarAnexos, apagarAnexo, lerAnexo } from "@/lib/anexos";
import { pareceNFe } from "@/lib/contabil/nfe";
import { usuarioAtual } from "@/lib/contexto";
import { today } from "@/lib/contabil/datas";
import { saveDocument } from "./documentos";
import { nextNumber } from "./razao";

export const DONO_CAIXA = "Inbox";

export type AbaCaixa = "entrada" | "pastas" | "arquivados";

export interface ArquivoRecebido {
  nome: string;
  bytes: Uint8Array;
  descricao?: string;
}

/** Grava os arquivos na caixa de entrada (ou direto numa pasta). */
export async function enviarParaCaixa(arquivos: ArquivoRecebido[], pasta = "") {
  if (!arquivos.length) throw new Error("Escolha pelo menos um arquivo.");
  // Tudo ou nada: uma mensagem de e-mail (ou um envio com vários arquivos) não entra pela metade.
  return salvarAnexos(arquivos.map((a) => ({ ownerType: DONO_CAIXA, fileName: a.nome, bytes: a.bytes, status: "INBOX" as const, folder: pasta, description: a.descricao ?? "" })));
}

type FiltroCaixa = { aba: AbaCaixa; pasta?: string };

function ondeNaCaixa(f: FiltroCaixa) {
  return f.aba === "arquivados"
    ? { ownerType: DONO_CAIXA, status: "ARCHIVED" }
    : f.aba === "pastas"
      ? { ownerType: DONO_CAIXA, status: "INBOX", folder: f.pasta ? f.pasta : { not: "" } }
      : { ownerType: DONO_CAIXA, status: "INBOX", folder: "" };
}

/** Spec 14 (R34): `pagina` opcional ({ skip, take }) para a tela não carregar a caixa inteira. */
export function listarCaixa(f: FiltroCaixa, pagina?: { skip: number; take: number }) {
  return prisma.attachment.findMany({ where: ondeNaCaixa(f), orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...pagina });
}

/** Total do mesmo filtro de `listarCaixa`, para a paginação (a pasta escolhida conta só os arquivos dela). */
export function contarNaCaixa(f: FiltroCaixa) {
  return prisma.attachment.count({ where: ondeNaCaixa(f) });
}

export async function contarCaixa() {
  const [entrada, pastas, arquivados] = await Promise.all([
    prisma.attachment.count({ where: { ownerType: DONO_CAIXA, status: "INBOX", folder: "" } }),
    prisma.attachment.count({ where: { ownerType: DONO_CAIXA, status: "INBOX", folder: { not: "" } } }),
    prisma.attachment.count({ where: { ownerType: DONO_CAIXA, status: "ARCHIVED" } }),
  ]);
  return { entrada, pastas, arquivados };
}

/** Arquivo ainda na caixa (entrada, pasta ou arquivados); erro se já foi para um registro. */
async function daCaixa(tx: Tx, id: string) {
  const a = await tx.attachment.findUnique({ where: { id } });
  if (!a || a.ownerType !== DONO_CAIXA || a.status === "ATTACHED") throw new Error("Este arquivo não está mais na caixa de documentos.");
  return a;
}

async function mudar(id: string, data: { status?: string; folder?: string; ownerType?: string; ownerId?: string | null }, summary: string, tx?: Tx) {
  const run = async (t: Tx) => {
    const before = await daCaixa(t, id);
    const after = await t.attachment.update({ where: { id }, data });
    await registrar(t, { entity: "Attachment", entityId: id, action: data.status === "ARCHIVED" ? "ARCHIVE" : "UPDATE", before, after, summary: `${summary}: ${before.fileName}` });
    return after;
  };
  return tx ? run(tx) : prisma.$transaction(run);
}

export async function moverParaPasta(id: string, pastaId: string) {
  const nome = pastaId ? (await prisma.inboxFolder.findUniqueOrThrow({ where: { id: pastaId } })).name : "";
  return mudar(id, { status: "INBOX", folder: nome }, nome ? `Movido para a pasta ${nome}` : "Movido para a caixa de entrada");
}

export const arquivarDocumento = (id: string) => mudar(id, { status: "ARCHIVED" }, "Arquivado");
export const restaurarDocumento = (id: string) => mudar(id, { status: "INBOX", folder: "" }, "Devolvido à caixa de entrada");

export async function excluirDocumentoRecebido(id: string) {
  await daCaixa(prisma, id);
  await apagarAnexo(id);
}

/** Registros que aceitam anexo pela caixa de documentos. */
const DONOS: Record<string, (id: string) => Promise<unknown>> = {
  Document: (id) => prisma.document.findUnique({ where: { id } }),
  ExpenseClaim: (id) => prisma.expenseClaim.findUnique({ where: { id } }),
  Contact: (id) => prisma.contact.findUnique({ where: { id } }),
  Item: (id) => prisma.item.findUnique({ where: { id } }),
};

export async function anexarARegistro(id: string, ownerType: string, ownerId: string, tx?: Tx) {
  const achar = DONOS[ownerType];
  if (!achar || !(await achar(ownerId))) throw new Error("Registro não encontrado.");
  return mudar(id, { status: "ATTACHED", folder: "", ownerType, ownerId }, "Anexado a um registro", tx);
}

/** Spec 07: arquivo XML que a conta a pagar lê como NF-e. */
export const ehXml = (nome: string) => /\.xml$/i.test(nome);

/** Spec 07: XML com o elemento infNFe; outro XML segue o fluxo comum (rascunho com o arquivo anexado). */
async function ehXmlDeNFe(id: string, nome: string): Promise<boolean> {
  if (!ehXml(nome)) return false;
  const l = await lerAnexo(id);
  return !!l && pareceNFe(l.bytes.toString("utf8"));
}

/**
 * Cria fatura ou conta a pagar em rascunho com o arquivo anexado e devolve o id; a tela abre o editor.
 * Spec 07: conta a pagar de XML de NF-e sai preenchida (fornecedor pelo CNPJ, itens, totais, chave),
 * pelo leitor `lerNFe`; o contato é opcional nesse caso. XML que não é NF-e segue o fluxo comum.
 */
export async function criarDocumentoDoArquivo(id: string, tipo: "BILL" | "INVOICE", contactId: string): Promise<string> {
  const a = await daCaixa(prisma, id);
  if (tipo === "BILL" && (await ehXmlDeNFe(id, a.fileName))) {
    const { criarContaDaNFe } = await import("./compras");
    return (await criarContaDaNFe(id, { contactId: contactId || null }))[0];
  }
  if (!contactId) throw new Error("Escolha o contato.");
  const u = usuarioAtual();
  return prisma.$transaction(async (tx) => {
    const docId = await saveDocument(
      { type: tipo, contactId, issueDate: today(), dueDate: today(), taxMode: "NONE", reference: "", lines: [{ description: a.fileName, quantity: 1, unitPrice: 0 }] },
      "draft",
      u.userName,
      tx,
    );
    await mudar(id, { status: "ATTACHED", folder: "", ownerType: "Document", ownerId: docId }, "Anexado a um rascunho", tx);
    return docId;
  });
}

/** Cria a despesa (rascunho) com os dados digitados e o arquivo como comprovante. */
export async function criarDespesaDoArquivo(id: string, d: { payee: string; description: string; date: Date; amount: number; accountId: string }): Promise<string> {
  if (!d.payee.trim()) throw new Error("Informe o favorecido.");
  if (!d.amount || d.amount <= 0) throw new Error("Informe o valor.");
  if (!d.accountId) throw new Error("Escolha a conta de despesa.");
  await daCaixa(prisma, id);
  const u = usuarioAtual();
  const userId = u.userId ?? (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
  return prisma.$transaction(async (tx) => {
    const number = await nextNumber(tx, "EXPENSE");
    const e = await tx.expenseClaim.create({ data: { number, userId, payee: d.payee.trim(), description: d.description, date: d.date, amount: d.amount, accountId: d.accountId, status: "DRAFT" } });
    await registrar(tx, { entity: "ExpenseClaim", entityId: e.id, action: "CREATE", after: e, summary: `Despesa criada da caixa de documentos: ${e.number}` });
    await mudar(id, { status: "ATTACHED", folder: "", ownerType: "ExpenseClaim", ownerId: e.id }, "Anexado a uma despesa", tx);
    return e.id;
  });
}

// ---------- Pastas ----------

const mesmoNome = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }) === 0;

async function nomeLivre(nome: string, exceto?: string) {
  const n = nome.trim();
  if (!n) throw new Error("Informe o nome da pasta.");
  const todas = await prisma.inboxFolder.findMany();
  if (todas.some((p) => p.id !== exceto && mesmoNome(p.name, n))) throw new Error("Já existe uma pasta com esse nome.");
  return n;
}

export function listarPastas() {
  return prisma.inboxFolder.findMany({ orderBy: { name: "asc" } });
}

export async function criarPasta(nome: string) {
  const n = await nomeLivre(nome);
  return prisma.inboxFolder.create({ data: { name: n } });
}

/** Renomeia a pasta e os arquivos que estão nela. */
export async function renomearPasta(id: string, nome: string) {
  const n = await nomeLivre(nome, id);
  await prisma.$transaction(async (tx) => {
    const p = await tx.inboxFolder.findUniqueOrThrow({ where: { id } });
    await tx.inboxFolder.update({ where: { id }, data: { name: n } });
    await tx.attachment.updateMany({ where: { ownerType: DONO_CAIXA, folder: p.name }, data: { folder: n } });
  });
}

/** Exclui a pasta; os arquivos dela voltam para a caixa de entrada. */
export async function excluirPasta(id: string) {
  await prisma.$transaction(async (tx) => {
    const p = await tx.inboxFolder.findUniqueOrThrow({ where: { id } });
    await tx.attachment.updateMany({ where: { ownerType: DONO_CAIXA, folder: p.name }, data: { folder: "" } });
    await tx.inboxFolder.delete({ where: { id } });
  });
}
