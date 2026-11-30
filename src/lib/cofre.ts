// Cofre dos dados (spec seguranca-dados): chave fora do banco, AES-256-GCM por campo e índice cego
// para busca de CPF/CNPJ. Só node:crypto. O prefixo "v1:" prepara a rotação de chave (fora do escopo).
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Campos cifrados por modelo; o que não está aqui fica em claro (ex.: Company.pixKey). */
export const CAMPOS_CIFRADOS = {
  Contact: ["document", "bankAgency", "bankAccount", "pixKey"],
  BankAccount: ["agency", "number", "cnabAgreement", "cnabCompanyCode", "pixKey"],
  ContaCobranca: ["convenio"],
  Webhook: ["secret"],
  DocumentShare: ["token"],
  ConfigServidor: ["smtpUrl", "apiChave"],
  ConfigCobranca: ["chave"],
  ConfigNota: ["chave"],
} as const;

export class ChaveErrada extends Error {}

/** Onde a chave dos dados vive: PRUMO_CHAVE_ARQUIVO vence; padrão <cwd>/storage/chave-dados.key. */
export function caminhoDaChave(): string {
  return process.env.PRUMO_CHAVE_ARQUIVO || path.join(process.cwd(), "storage", "chave-dados.key");
}

let chaveCache: Buffer | null = null;

/** Chave de 32 bytes: PRUMO_CHAVE_DADOS (base64) > arquivo > gera o arquivo (modo 600) e avisa. */
export function chaveDados(): Buffer {
  if (chaveCache) return chaveCache;
  const env = process.env.PRUMO_CHAVE_DADOS;
  if (env) {
    const b = Buffer.from(env, "base64");
    if (b.length === 32) {
      chaveCache = b;
      return b;
    }
  }
  const arquivo = caminhoDaChave();
  if (fs.existsSync(arquivo)) {
    const b = fs.readFileSync(arquivo);
    if (b.length === 32) {
      chaveCache = b;
      return b;
    }
  }
  const nova = randomBytes(32);
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, nova, { mode: 0o600 });
  console.log(`Prumo: chave dos dados criada em ${arquivo}. Guarde uma cópia junto dos backups.`);
  chaveCache = nova;
  return nova;
}

/** Derivação HKDF-SHA256 para um rótulo (índice cego, backup...): 32 bytes. */
export function chaveDerivada(rotulo: string): Buffer {
  return Buffer.from(hkdfSync("sha256", chaveDados(), Buffer.from("prumo"), Buffer.from(rotulo), 32));
}

const RE_CIFRADO = /^v1:[A-Za-z0-9_-]{38,}$/;

/** "v1:..." passado por cifrar()? */
export function cifrado(v: string): boolean {
  return RE_CIFRADO.test(v);
}

/** Cifra um valor; "" fica ""; v1: digitado ou não, toda string não vazia é cifrada (B4). */
export function cifrar(v: string): string {
  if (v === "") return v;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chaveDados(), iv);
  const dados = Buffer.concat([c.update(v, "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), dados]).toString("base64url");
}

/** Decifra; não cifrado volta igual; cifrado que não abre com esta chave: ChaveErrada. */
export function decifrar(v: string): string {
  if (!cifrado(v)) return v;
  const bruto = Buffer.from(v.slice(3), "base64url");
  if (bruto.length < 29) throw new ChaveErrada(mensagemChaveErrada());
  const iv = bruto.subarray(0, 12);
  const tag = bruto.subarray(12, 28);
  const dados = bruto.subarray(28);
  try {
    const d = createDecipheriv("aes-256-gcm", chaveDados(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(dados), d.final()]).toString("utf8");
  } catch {
    throw new ChaveErrada(mensagemChaveErrada());
  }
}

function mensagemChaveErrada(): string {
  return `A chave dos dados não abre os dados deste banco. Confira PRUMO_CHAVE_DADOS ou o arquivo ${caminhoDaChave()}.`;
}

/** Índice cego do CPF/CNPJ: HMAC-SHA256 hex com chaveDerivada("indice-cego"), só dos dígitos. */
export function indiceCego(v: string): string {
  const digitos = String(v ?? "").replace(/\D/g, "");
  if (!digitos) return "";
  return createHmac("sha256", chaveDerivada("indice-cego")).update(digitos).digest("hex");
}

/** CPF/CNPJ só com dígitos e pontuação (11 ou 14 dígitos) acha pelo índice cego; senão null. */
export { digitosDeDocumento } from "@/lib/contatos/filtro";

/** "" -> ""; até 4 chars -> "••••"; senão "••••" + últimos 4. */
export function mascarar(v: string): string {
  if (!v) return "";
  return v.length <= 4 ? "••••" : "••••" + v.slice(-4);
}
