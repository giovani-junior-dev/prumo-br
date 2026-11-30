// Certificados X.509 gerados na hora do teste (RSA 2048, node:crypto), para assinar NF-e de teste:
// um autoassinado avulso e uma cadeia de teste (raiz → AC intermediária → emitente), que entra na conferência
// pelo parâmetro `confianca`. O node não monta certificado; o DER é escrito aqui com o mínimo do ASN.1.
// Nenhum dado real.
import { createSign, generateKeyPairSync, X509Certificate, type KeyObject } from "node:crypto";
import type { CadeiaConfiavel } from "@/lib/contabil/icp-brasil";

const comprimento = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag: number, ...partes: Buffer[]) => {
  const v = Buffer.concat(partes);
  return Buffer.concat([Buffer.from([tag]), comprimento(v.length), v]);
};
const sequencia = (...p: Buffer[]) => tlv(0x30, ...p);
const conjunto = (...p: Buffer[]) => tlv(0x31, ...p);
const inteiro = (b: Buffer) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
function oid(s: string): Buffer {
  const p = s.split(".").map(Number);
  const out = [40 * p[0] + p[1]];
  for (const x of p.slice(2)) {
    const enc = [x & 0x7f];
    for (let y = x >> 7; y > 0; y >>= 7) enc.unshift((y & 0x7f) | 0x80);
    out.push(...enc);
  }
  return tlv(0x06, Buffer.from(out));
}
const nome = (cn: string) => sequencia(conjunto(sequencia(oid("2.5.4.3"), tlv(0x0c, Buffer.from(cn, "utf8")))));
const utc = (d: Date) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"));
/** basicConstraints crítico: cA verdadeiro para AC; vazio (cA falso) para o emitente. */
const restricoes = (ca: boolean) => sequencia(oid("2.5.29.19"), tlv(0x01, Buffer.from([0xff])), tlv(0x04, ca ? sequencia(tlv(0x01, Buffer.from([0xff]))) : sequencia()));

/** subjectAltName com um otherName [0] { OID, [0] OCTET STRING }. */
const nomeAlternativo = (d: DocumentoNoCertificado) =>
  sequencia(oid("2.5.29.17"), tlv(0x04, sequencia(tlv(0xa0, oid(d.oid), tlv(0xa0, tlv(0x04, Buffer.from(d.valor, "latin1")))))));

let serial = 0x1300;

/** Documento do titular no SubjectAltName, como na ICP-Brasil: 2.16.76.1.3.3 = CNPJ (e-CNPJ); 2.16.76.1.3.1 = nascimento + CPF (e-CPF). */
export interface DocumentoNoCertificado {
  oid: "2.16.76.1.3.3" | "2.16.76.1.3.1";
  valor: string;
}

interface Emissao {
  cn: string;
  san?: DocumentoNoCertificado;
  ca?: boolean;
  /** validade (padrão: 2020 a 2035, cobrindo a emissão das notas de teste) */
  de?: Date;
  ate?: Date;
  /** quem assina; sem emissor, autoassinado */
  emissor?: { cn: string; privateKey: KeyObject };
}

function emitir(e: Emissao) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const algoritmo = sequencia(oid("1.2.840.113549.1.1.11"), Buffer.from([0x05, 0x00])); // sha256WithRSAEncryption
  const tbs = sequencia(
    tlv(0xa0, inteiro(Buffer.from([2]))), // versão 3
    inteiro(Buffer.from([0x13, (serial >> 8) & 0xff, serial++ & 0xff])),
    algoritmo,
    nome(e.emissor?.cn ?? e.cn),
    sequencia(utc(e.de ?? new Date("2020-01-01T00:00:00Z")), utc(e.ate ?? new Date("2035-12-31T23:59:59Z"))),
    nome(e.cn),
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, sequencia(restricoes(!!e.ca), ...(e.san ? [nomeAlternativo(e.san)] : []))),
  );
  const assinatura = createSign("sha256").update(tbs).sign(e.emissor?.privateKey ?? privateKey);
  const der = sequencia(tbs, algoritmo, tlv(0x03, Buffer.concat([Buffer.from([0]), assinatura])));
  return { cn: e.cn, privateKey, x509: new X509Certificate(der), der };
}

export interface CertificadoDeTeste {
  /** chave privada PKCS#8 em PEM */
  privateKey: string;
  /** DER do certificado em base64 (como vai no X509Certificate da assinatura) */
  certificadoBase64: string;
  cn: string;
}

const paraTeste = (c: ReturnType<typeof emitir>): CertificadoDeTeste => ({ privateKey: c.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), certificadoBase64: c.der.toString("base64"), cn: c.cn });

/** Certificado autoassinado avulso: assina, mas não encadeia em raiz nenhuma. */
export function gerarCertificado(cn = "EMPRESA FICTICIA DE TESTE LTDA:11222333000181", validade: { de?: Date; ate?: Date } = {}): CertificadoDeTeste {
  const c = emitir({ cn, ...validade });
  if (!c.x509.verify(c.x509.publicKey)) throw new Error("certificado de teste mal formado");
  return paraTeste(c);
}

export interface CadeiaDeTeste {
  /** para passar em `{ confianca }`: a raiz de teste e a AC intermediária */
  confianca: CadeiaConfiavel;
  /** certificado do emitente, assinado pela AC intermediária */
  emitente: CertificadoDeTeste;
  raiz: string;
}

/** Raiz de teste → AC intermediária → emitente. Validades configuráveis para testar a data de emissão. */
export function gerarCadeiaDeTeste(opts: { emitente?: { de?: Date; ate?: Date }; intermediaria?: { de?: Date; ate?: Date }; cn?: string; san?: DocumentoNoCertificado } = {}): CadeiaDeTeste {
  const raiz = emitir({ cn: "AC Raiz de Teste (fictícia)", ca: true });
  const ac = emitir({ cn: "AC Intermediária de Teste (fictícia)", ca: true, emissor: raiz, ...opts.intermediaria });
  const emitente = emitir({ cn: opts.cn ?? "EMPRESA FICTICIA DE TESTE LTDA:11222333000181", emissor: ac, san: opts.san, ...opts.emitente });
  return { confianca: { raizes: [raiz.x509], intermediarias: [ac.x509] }, emitente: paraTeste(emitente), raiz: raiz.cn };
}
