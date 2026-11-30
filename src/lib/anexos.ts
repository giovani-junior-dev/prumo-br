// Anexos em disco: STORAGE_DIR (padrão storage/anexos), um arquivo por anexo em aaaa/mm/<id>.
// Trocar por S3 depois exige só outra implementação destas funções.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { usuarioAtual } from "@/lib/contexto";
import { registrar } from "@/lib/auditoria";
import { PeriodoBloqueado, checarBloqueio } from "@/lib/contabil/bloqueio";

export const LIMITE_ANEXO = 10 * 1024 * 1024;

/** Formato do Attachment.path no disco: aaaa/mm/<32 hex> (gerado pelo salvarAnexos). */
export const RE_CAMINHO_ANEXO = /^\d{4}\/\d{2}\/[0-9a-f]{32}$/;

/**
 * Caminho absoluto no disco de um Attachment.path. Só aceita o formato da lista branca e
 * garante que o resultado fica dentro da pasta de anexos (B3, spec correcoes-bughunter).
 */
export function caminhoDoAnexo(rel: string): string {
  if (!RE_CAMINHO_ANEXO.test(rel)) throw new Error("Caminho de anexo inválido.");
  const raiz = pastaAnexos();
  const alvo = path.resolve(raiz, rel);
  if (!alvo.startsWith(raiz + path.sep)) throw new Error("Caminho de anexo inválido.");
  return alvo;
}

/** Lista branca de ownerType do upload (spec seguranca-dados 12): "Inbox" é o DONO_CAIXA da caixa de documentos. */
export const TIPOS_DE_DONO = ["COMPANY", "Document", "ExpenseClaim", "Item", "Inbox", "Contact", "ReportSchedule"] as const;

/** Extensões aceitas e o tipo MIME servido. */
export const TIPOS_ANEXO: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  xml: "application/xml",
  csv: "text/csv",
  ofx: "application/x-ofx",
  txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** Erro de validação do anexo, com o status HTTP que a rota devolve. */
export class AnexoInvalido extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413,
  ) {
    super(message);
  }
}

// Pasta de dados em runtime: o turbopackIgnore tira o caminho dinâmico da análise do trace do build,
// que senão empacotaria o projeto inteiro no servidor.
export const pastaAnexos = () => path.resolve(/*turbopackIgnore: true*/ process.env.STORAGE_DIR || path.join("storage", "anexos"));

const MAX_NOME = 180;
const extensao = (nome: string) => (nome.includes(".") ? nome.split(".").pop()!.toLowerCase() : "");

/**
 * Só o nome (sem pastas), sem caracteres que quebram o sistema de arquivos ou o cabeçalho HTTP, até
 * 180 caracteres. Nome longo perde o fim do nome, não a extensão (spec 13: "a…a.pdf" com 200
 * caracteres continua .pdf).
 */
export function sanitizarNome(nome: string): string {
  const base = nome.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const limpo = base.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim();
  if (limpo.length <= MAX_NOME) return limpo || "arquivo";
  const ext = extensao(limpo);
  const sufixo = ext && ext.length <= 10 ? limpo.slice(limpo.length - ext.length - 1) : "";
  return limpo.slice(0, MAX_NOME - sufixo.length) + sufixo;
}

/** Regras próprias de um tipo de dono. COMPANY guarda o logo da empresa (spec 03). */
export const REGRAS_POR_DONO: Record<string, { tipos: Record<string, string>; limite: number; descricao: string }> = {
  COMPANY: {
    tipos: { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml" },
    limite: 1024 * 1024,
    descricao: "PNG, JPG ou SVG até 1 MB",
  },
  NotaFiscal: {
    tipos: { xml: "application/xml", pdf: "application/pdf" },
    limite: 5 * 1024 * 1024,
    descricao: "XML ou PDF até 5 MB",
  },
};

/** Confere tamanho e tipo (pela regra do dono, quando houver); devolve o MIME pela extensão. */
export function validarAnexo(nome: string, tamanho: number, ownerType = ""): string {
  const regra = REGRAS_POR_DONO[ownerType];
  if (regra) {
    const mime = regra.tipos[extensao(nome)];
    if (tamanho > regra.limite || !mime) throw new AnexoInvalido(`Envie ${regra.descricao}.`, tamanho > regra.limite ? 413 : 400);
    return mime;
  }
  if (tamanho > LIMITE_ANEXO) throw new AnexoInvalido("Arquivo maior que 10 MB.", 413);
  const mime = TIPOS_ANEXO[extensao(nome)];
  if (!mime) throw new AnexoInvalido(`Tipo de arquivo não permitido. Envie ${Object.keys(TIPOS_ANEXO).join(", ")}.`, 400);
  return mime;
}

export interface NovoAnexo {
  ownerType: string;
  ownerId?: string | null;
  fileName: string;
  bytes: Uint8Array;
  folder?: string;
  status?: "ATTACHED" | "INBOX" | "ARCHIVED";
  /** Spec 08: texto livre da caixa de documentos (remetente e assunto do e-mail). */
  description?: string;
}

/** Valida, grava o arquivo e cria o registro. Se o banco falhar, o arquivo é apagado. */
export async function salvarAnexo(a: NovoAnexo) {
  return (await salvarAnexos([a]))[0];
}

/**
 * Tudo ou nada (spec 13): valida todos antes de gravar; grava os arquivos e cria os registros numa
 * transação só. Se um arquivo ou o banco falhar, apaga os arquivos já gravados e nenhum registro fica.
 */
export async function salvarAnexos(lista: NovoAnexo[]) {
  const agora = new Date();
  const pasta = `${agora.getUTCFullYear()}/${String(agora.getUTCMonth() + 1).padStart(2, "0")}`;
  const preparados = lista.map((a) => {
    const fileName = sanitizarNome(a.fileName);
    const mime = validarAnexo(fileName, a.bytes.byteLength, a.ownerType);
    const id = randomUUID().replace(/-/g, "");
    return { a, fileName, mime, id, rel: `${pasta}/${id}` };
  });
  const gravados: string[] = [];
  try {
    for (const p of preparados) {
      const destino = path.join(pastaAnexos(), p.rel);
      await mkdir(path.dirname(destino), { recursive: true });
      gravados.push(destino);
      await writeFile(destino, p.a.bytes);
    }
    return await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const { a, fileName, mime, id, rel } of preparados) {
        const row = await tx.attachment.create({
          data: {
            id,
            ownerType: a.ownerType,
            ownerId: a.ownerId || null,
            fileName,
            mime,
            size: a.bytes.byteLength,
            sha256: createHash("sha256").update(a.bytes).digest("hex"),
            path: rel,
            folder: a.folder ?? "",
            status: a.status ?? "ATTACHED",
            description: a.description ?? "",
            uploadedBy: usuarioAtual().userName,
          },
        });
        await registrar(tx, { entity: "Attachment", entityId: id, action: "CREATE", after: row, summary: `Anexo ${fileName}` });
        rows.push(row);
      }
      return rows;
    });
  } catch (e) {
    await Promise.all(gravados.map((d) => rm(d, { force: true })));
    throw e;
  }
}

export async function lerAnexo(id: string) {
  const anexo = await prisma.attachment.findUnique({ where: { id } });
  if (!anexo) return null;
  try {
    return { anexo, bytes: await readFile(caminhoDoAnexo(anexo.path)) };
  } catch {
    return null; // path inválido ou arquivo ausente: vira 404 na rota
  }
}

/** Apaga o registro e o arquivo. Anexo de documento com emissão em período bloqueado é recusado. */
export async function apagarAnexo(id: string) {
  const anexo = await prisma.attachment.findUnique({ where: { id } });
  if (!anexo) return false;
  if (anexo.ownerType === "Document" && anexo.ownerId) {
    const [doc, empresa] = await Promise.all([
      prisma.document.findUnique({ where: { id: anexo.ownerId }, select: { issueDate: true } }),
      prisma.company.findFirst({ select: { lockDate: true, hardLockDate: true } }),
    ]);
    if (doc) {
      try {
        checarBloqueio(doc.issueDate, empresa ?? {}, usuarioAtual().role);
      } catch {
        throw new PeriodoBloqueado("Período bloqueado: o anexo deste documento não pode ser apagado.");
      }
    }
  }
  // Path inválido: apaga só o registro, sem tocar no disco (B3).
  let destino: string | null = null;
  try {
    destino = caminhoDoAnexo(anexo.path);
  } catch {
    // segue sem arquivo para apagar
  }
  await prisma.$transaction(async (tx) => {
    await tx.attachment.delete({ where: { id } });
    await registrar(tx, { entity: "Attachment", entityId: id, action: "DELETE", before: anexo, summary: `Anexo ${anexo.fileName}` });
  });
  if (destino) await rm(destino, { force: true });
  return true;
}

export function listarAnexos(ownerType: string, ownerId: string) {
  return prisma.attachment.findMany({ where: { ownerType, ownerId }, orderBy: { createdAt: "desc" } });
}

/** Imagem e PDF abrem no navegador; o resto é baixado. */
export const abreNoNavegador = (mime: string) => mime === "application/pdf" || mime.startsWith("image/");
