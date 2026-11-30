// Cadeia de confiança da assinatura da NF-e (spec 13, X11): raízes e ACs da ICP-Brasil gravadas em
// src/lib/contabil/icp-brasil/ (origem em ORIGEM.md; atualizar com `node scripts/icp-brasil.mjs`).
// Os testes passam a própria cadeia (gerada em tempo de execução) pelo parâmetro `confianca`; não há
// variável de ambiente nem outra forma de desligar a conferência.
import { X509Certificate } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { formatDate } from "./datas";

export interface CadeiaConfiavel {
  /** âncoras: só uma cadeia que termina numa delas é aceita */
  raizes: X509Certificate[];
  /** ACs intermediárias conhecidas (a nota costuma trazer só o certificado do emitente) */
  intermediarias: X509Certificate[];
}

/** Certificados de um texto PEM (vários blocos; linhas fora dos blocos são ignoradas). */
export function certificadosDoPem(texto: string): X509Certificate[] {
  return (texto.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map((b) => new X509Certificate(b));
}

let icpBrasil: CadeiaConfiavel | null = null;

/** Raízes e intermediárias da ICP-Brasil do repositório (lidas uma vez). */
export function cadeiaIcpBrasil(): CadeiaConfiavel {
  if (icpBrasil) return icpBrasil;
  const pasta = path.join(process.cwd(), "src", "lib", "contabil", "icp-brasil");
  const raizes = readdirSync(path.join(pasta, "raizes"))
    .filter((f) => f.endsWith(".pem"))
    .flatMap((f) => certificadosDoPem(readFileSync(path.join(pasta, "raizes", f), "utf8")));
  const intermediarias = certificadosDoPem(readFileSync(path.join(pasta, "intermediarias.pem"), "utf8"));
  if (!raizes.length) throw new Error("Certificados raiz da ICP-Brasil não encontrados em src/lib/contabil/icp-brasil/raizes.");
  icpBrasil = { raizes, intermediarias };
  return icpBrasil;
}

const titular = (c: X509Certificate) => /CN=([^\n]+)/.exec(c.subject)?.[1] ?? c.subject;
const mesmo = (a: X509Certificate, b: X509Certificate) => a.fingerprint256 === b.fingerprint256;

/** Chave pública do certificado; null quando o OpenSSL não lê o algoritmo (ex.: a raiz v7, OID 1.3.6.1.4.1.44588.2.1). */
function chave(c: X509Certificate) {
  try {
    return c.publicKey;
  } catch {
    return null;
  }
}

/** `pai` é uma AC que emitiu `filho`: nome do emissor, chave e assinatura conferem. */
function emitiu(filho: X509Certificate, pai: X509Certificate): boolean {
  const k = pai.ca ? chave(pai) : null;
  if (!k) return false;
  try {
    return filho.checkIssued(pai) && filho.verify(k);
  } catch {
    return false;
  }
}

/** Caminho do certificado até uma raiz da cadeia de confiança (o próprio certificado primeiro); vazio quando não fecha. */
export function caminhoAteARaiz(cert: X509Certificate, confianca: CadeiaConfiavel, extras: X509Certificate[] = []): X509Certificate[] {
  const ehRaiz = (c: X509Certificate) => confianca.raizes.some((r) => mesmo(r, c));
  const candidatos = [...confianca.raizes, ...confianca.intermediarias, ...extras];
  const subir = (c: X509Certificate, caminho: X509Certificate[]): X509Certificate[] => {
    if (ehRaiz(c)) return [...caminho, c];
    if (caminho.length >= 8) return [];
    for (const pai of candidatos) {
      if (mesmo(pai, c) || caminho.some((p) => mesmo(p, pai)) || !emitiu(c, pai)) continue;
      const achado = subir(pai, [...caminho, c]);
      if (achado.length) return achado;
    }
    return [];
  };
  return subir(cert, []);
}

/**
 * Confere que o certificado do emitente encadeia até uma raiz confiável e que toda a cadeia valia na data de
 * emissão. Devolve o titular da raiz; erro com mensagem clara quando não fecha ou está fora da validade.
 */
export function conferirCadeia(folha: X509Certificate, extras: X509Certificate[], emissao: Date, confianca: CadeiaConfiavel): { raiz: string } {
  const prefixo = "A assinatura digital da NF-e não é de um certificado da ICP-Brasil";
  if (folha.ca) throw new Error(`${prefixo}: "${titular(folha)}" é de uma autoridade certificadora, não do emitente.`);
  const caminho = caminhoAteARaiz(folha, confianca, extras);
  if (!caminho.length) {
    const emissor = /CN=([^\n]+)/.exec(folha.issuer)?.[1] ?? folha.issuer;
    throw new Error(`${prefixo}: a cadeia de "${titular(folha)}" não chega a uma raiz confiável (emitido por "${emissor}").`);
  }
  for (const c of caminho) {
    if (emissao < c.validFromDate || emissao > c.validToDate) {
      throw new Error(`O certificado da assinatura digital da NF-e não valia na emissão da nota (${formatDate(emissao)}): "${titular(c)}" vale de ${formatDate(c.validFromDate)} a ${formatDate(c.validToDate)}.`);
    }
  }
  return { raiz: titular(caminho[caminho.length - 1]) };
}

/** OIDs da ICP-Brasil no SubjectAltName (otherName): e-CNPJ e e-CPF. */
const OID_CNPJ = Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x03]); // 2.16.76.1.3.3
const OID_CPF = Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x01]); // 2.16.76.1.3.1 (nascimento + CPF + ...)

/** Valor do otherName depois do OID: [0] { OCTET/Printable/UTF8/IA5 STRING }. */
function valorDoOutroNome(der: Buffer, oid: Buffer): string | null {
  const i = der.indexOf(oid);
  if (i < 0) return null;
  let p = i + oid.length;
  const comprimento = () => {
    const b = der[p++];
    if (b < 0x80) return b;
    let n = 0;
    for (let k = 0; k < (b & 0x7f); k++) n = (n << 8) | der[p++];
    return n;
  };
  if (der[p] !== 0xa0) return null;
  p++;
  comprimento();
  if (![0x04, 0x13, 0x0c, 0x16].includes(der[p])) return null;
  p++;
  const n = comprimento();
  return der.subarray(p, p + n).toString("latin1");
}

/**
 * B6: CNPJ ou CPF do titular do certificado ICP-Brasil: OID 2.16.76.1.3.3 (CNPJ) ou 2.16.76.1.3.1 (CPF nas
 * posições 9 a 19) do SubjectAltName; sem eles, o sufixo ":documento" do CN (padrão dos e-CNPJ). Null quando não há.
 */
export function documentoDoCertificado(c: X509Certificate): string | null {
  const limpo = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const cnpj = valorDoOutroNome(c.raw, OID_CNPJ);
  if (cnpj && limpo(cnpj).length === 14) return limpo(cnpj);
  const cpf = valorDoOutroNome(c.raw, OID_CPF);
  if (cpf && /^\d{11}$/.test(cpf.slice(8, 19))) return cpf.slice(8, 19);
  const doCn = /:([0-9A-Z]{11}|[0-9A-Z]{14})$/i.exec(titular(c).trim());
  return doCn ? doCn[1].toUpperCase() : null;
}
