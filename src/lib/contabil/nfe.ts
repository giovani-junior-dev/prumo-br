// Leitura do XML da NF-e (modelo 55) [X11]: um leitor de XML mínimo (elementos, atributos, texto, CDATA,
// comentários e entidades) e a extração dos campos que a conta a pagar usa. Prefixos de namespace são
// ignorados (nfe:det e det são o mesmo elemento). Spec 13: assinatura XML-DSig conferida com xml-crypto
// e @xmldom/xmldom, estrutura do modelo 55 e crédito de ICMS, PIS e COFINS nas linhas.
import { X509Certificate } from "node:crypto";
import { DOMParser } from "@xmldom/xmldom";
import { SignedXml } from "xml-crypto";
import { parseDate } from "./datas";
import { formatBRL } from "./dinheiro";
import { validarCnpj, validarCpf } from "./contatos";
import { cadeiaIcpBrasil, conferirCadeia, documentoDoCertificado, type CadeiaConfiavel } from "./icp-brasil";
import { autorizadoraDoCnpj } from "./nfe-autorizadoras";
import { LIMITES } from "@/lib/limites";

export interface NoXml {
  nome: string;
  atributos: Record<string, string>;
  filhos: NoXml[];
  texto: string;
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodificar(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTIDADES[e] ?? m;
  });
}

const semPrefixo = (nome: string) => nome.slice(nome.indexOf(":") + 1);

const ERRO_DOCTYPE = "XML com DOCTYPE não é aceito: a NF-e não usa DTD nem entidades declaradas.";

/** Maior XML aceito (1 MB): uma NF-e tem poucas dezenas de KB. */
export const LIMITE_XML = 1024 * 1024;

/** Recusa XML maior que o limite antes de ler (em caracteres; o serviço confere os bytes do arquivo). */
export function exigirTamanhoXml(tamanho: number) {
  if (tamanho > LIMITE_XML) throw new Error("O XML passa de 1 MB e não é lido.");
}

/** O texto tem o elemento infNFe (XML de NF-e); serve para escolher o caminho sem ler a árvore. */
export const pareceNFe = (xml: string) => /<(\w+:)?infNFe[\s>]/.test(xml);

// Um atributo por vez, ancorado (sticky): sem volta atrás entre tentativas, o custo é linear.
const ATRIBUTO = /\s*([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

function lerAtributos(texto: string, no: NoXml) {
  let pos = 0;
  while (pos < texto.length) {
    ATRIBUTO.lastIndex = pos;
    const a = ATRIBUTO.exec(texto);
    if (!a) {
      if (texto.slice(pos).trim()) throw new Error(`XML inválido: atributo malformado em <${no.nome}>.`);
      return;
    }
    no.atributos[semPrefixo(a[1])] = decodificar(a[2] ?? a[3] ?? "");
    pos = ATRIBUTO.lastIndex;
  }
}

/** Árvore do XML. Erro quando o texto não é XML bem formado ou passa de 1 MB. */
export function lerXml(xml: string): NoXml {
  exigirTamanhoXml(xml.length);
  const raiz: NoXml = { nome: "#documento", atributos: {}, filhos: [], texto: "" };
  const pilha: NoXml[] = [raiz];
  let i = 0;
  const topo = () => pilha[pilha.length - 1];
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      topo().texto += decodificar(xml.slice(i));
      break;
    }
    if (lt > i) topo().texto += decodificar(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const fim = xml.indexOf("-->", lt);
      if (fim < 0) throw new Error("XML inválido: comentário sem fim.");
      i = fim + 3;
    } else if (xml.startsWith("<![CDATA[", lt)) {
      const fim = xml.indexOf("]]>", lt);
      if (fim < 0) throw new Error("XML inválido: CDATA sem fim.");
      topo().texto += xml.slice(lt + 9, fim);
      i = fim + 3;
    } else if (xml.startsWith("<?", lt)) {
      // R9: termina em "?>", como no parser da assinatura, e só vale no prólogo (antes do elemento raiz)
      if (raiz.filhos.length) throw new Error("XML inválido: instrução de processamento fora do prólogo.");
      const fim = xml.indexOf("?>", lt + 2);
      if (fim < 0) throw new Error("XML inválido: instrução de processamento sem fim.");
      i = fim + 2;
    } else if (xml.startsWith("<!", lt)) {
      // D2: NF-e não usa DTD; DOCTYPE (com entidades) é recusado em vez de ignorado
      if (/^<!DOCTYPE/i.test(xml.slice(lt, lt + 9))) throw new Error(ERRO_DOCTYPE);
      throw new Error('XML inválido: declaração "<!" que não é comentário nem CDATA.');
    } else if (xml[lt + 1] === "/") {
      const fim = xml.indexOf(">", lt);
      if (fim < 0) throw new Error("XML inválido.");
      const nome = semPrefixo(xml.slice(lt + 2, fim).trim());
      const aberto = pilha.pop();
      if (!aberto || aberto === raiz || aberto.nome !== nome) throw new Error(`XML inválido: </${nome}> sem abertura.`);
      i = fim + 1;
    } else {
      const fim = xml.indexOf(">", lt);
      if (fim < 0) throw new Error("XML inválido.");
      let corpo = xml.slice(lt + 1, fim);
      const vazio = corpo.endsWith("/");
      if (vazio) corpo = corpo.slice(0, -1);
      const m = /^([^\s/>]+)\s*([\s\S]*)$/.exec(corpo.trim());
      if (!m) throw new Error("XML inválido.");
      const no: NoXml = { nome: semPrefixo(m[1]), atributos: {}, filhos: [], texto: "" };
      lerAtributos(m[2], no);
      topo().filhos.push(no);
      if (!vazio) pilha.push(no);
      i = fim + 1;
    }
  }
  if (pilha.length > 1) throw new Error(`XML inválido: <${topo().nome}> sem fechamento.`);
  return raiz;
}

/** Primeiro descendente com esse nome (busca em profundidade). */
export function achar(no: NoXml | undefined, nome: string): NoXml | undefined {
  if (!no) return undefined;
  for (const f of no.filhos) {
    if (f.nome === nome) return f;
    const r = achar(f, nome);
    if (r) return r;
  }
  return undefined;
}

/** Todos os descendentes com esse nome, na ordem do documento. */
export function acharTodos(no: NoXml | undefined, nome: string, out: NoXml[] = []): NoXml[] {
  for (const f of no?.filhos ?? []) {
    if (f.nome === nome) out.push(f);
    else acharTodos(f, nome, out);
  }
  return out;
}

/** Texto do filho direto (ou de um caminho "a/b"), sem espaços nas pontas. */
export function textoDe(no: NoXml | undefined, caminho: string): string {
  let atual = no;
  for (const parte of caminho.split("/")) atual = atual?.filhos.find((f) => f.nome === parte);
  return atual?.texto.trim() ?? "";
}

const centavos = (s: string) => (s ? Math.round(Number(s) * 100) : 0);
const numero = (s: string) => (s ? Number(s) : 0);

export interface ItemNFe {
  descricao: string;
  ncm: string;
  quantidade: number;
  /** centavos, arredondado (a NF-e tem até 10 casas) */
  valorUnitario: number;
  /** vProd em centavos */
  valor: number;
  /** vDesc em centavos */
  desconto: number;
  /** spec 13 (S7): vFrete do item em centavos (entra no custo de aquisição) */
  frete: number;
  /** spec 13 (S9): vSeg do item em centavos (entra no custo de aquisição) */
  seguro: number;
  /** spec 13 (S9): vOutro do item em centavos (outras despesas acessórias, entram no custo de aquisição) */
  outros: number;
  /** spec 13: impostos do item em centavos (ICMS creditável, ICMS destacado, PIS e COFINS do fornecedor, IPI) */
  impostos: { icms: number; icmsDestacado: number; pis: number; cofins: number; ipi: number };
}

/** spec 13: impostos que dão crédito na compra, na ordem das linhas da conta. */
export type ImpostoCreditavel = "ICMS" | "PIS" | "COFINS" | "IPI";
export const IMPOSTOS_CREDITAVEIS: readonly ImpostoCreditavel[] = ["ICMS", "PIS", "COFINS", "IPI"];
/** Impostos que a alíquota de compra credita pelo nome dos componentes; o IPI vem da configuração da empresa (S9). */
const IMPOSTOS_DA_ALIQUOTA: readonly ImpostoCreditavel[] = ["ICMS", "PIS", "COFINS"];

/** spec 13: situação da assinatura digital (XML-DSig) da nota. */
export interface AssinaturaNFe {
  situacao: "VALIDA" | "AUSENTE";
  /** titular do certificado (subject) */
  titular: string;
  /** algoritmo de digest da referência */
  algoritmo: string;
  /** titular da raiz da ICP-Brasil em que a cadeia do certificado fecha */
  raiz: string;
}

/**
 * Spec 13: protocolo de autorização da SEFAZ (protNFe filho do nfeProc). AUTORIZADA só com cStat 100/150,
 * protocolo ligado à nota assinada e protNFe assinado por certificado de uma autorizadora (M1);
 * SEM_ASSINATURA_SEFAZ quando o protNFe confere com a nota mas não tem assinatura (protocolo informado no
 * arquivo); NAO_CONFERIDO quando não dá para ligar o protocolo à nota ou a assinatura não é de autorizadora.
 */
export interface ProtocoloNFe {
  situacao: "AUTORIZADA" | "NAO_AUTORIZADA" | "NAO_CONFERIDO" | "SEM_ASSINATURA_SEFAZ" | "AUSENTE";
  cStat: string;
  motivo: string;
  numero: string;
  /** M1: por que o protocolo não foi conferido */
  naoConferido?: string;
  /** M1: titular do certificado que assinou o protocolo AUTORIZADA (base do CNPJ e nome da lista de autorizadoras) */
  autorizadora?: { cnpjBase: string; nome: string };
}

/** Spec 13: cadeia de confiança da assinatura; sem ela, a da ICP-Brasil do repositório. */
export interface OpcoesNFe {
  confianca?: CadeiaConfiavel;
}

export const AVISO_SEM_ASSINATURA = "NF-e sem assinatura digital: o XML não prova que a nota veio do emitente. Confira a chave no portal da SEFAZ antes de pagar.";

export const AVISO_SEM_PROTOCOLO =
  "NF-e sem o protocolo de autorização da SEFAZ (nfeProc com cStat 100): não há prova de que a SEFAZ autorizou a nota com o certificado válido na emissão. Confira a chave no portal da SEFAZ antes de pagar.";

/** Spec 13 (M1): Consulta Pública do Portal Nacional da NF-e (menu "Consultar NF-e" do portal). */
export const AVISO_PROTOCOLO_SEM_ASSINATURA =
  "Protocolo informado no arquivo, sem assinatura da SEFAZ: o XML não prova que a SEFAZ autorizou a nota. Confira a chave na Consulta Pública do Portal Nacional da NF-e antes de pagar.";

export const CONSULTA_PUBLICA_NFE = "https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=";

/**
 * M1: chave e link da Consulta Pública, sempre: mesmo AUTORIZADA (assinado por certificado de uma base
 * autorizadora) não é consulta à SEFAZ, e só a consulta mostra cancelamento ou denegação posterior.
 */
export function consultaPublicaDaNota(n: NotaFiscal): { chave: string; url: string } {
  return { chave: n.chave, url: CONSULTA_PUBLICA_NFE };
}

/** M1: rótulo do protocolo AUTORIZADA (o que foi provado: a assinatura de uma autorizadora, não uma consulta à SEFAZ). */
export function rotuloDaAutorizacao(p: ProtocoloNFe): string {
  return `Protocolo assinado pela autorizadora (CNPJ base ${p.autorizadora?.cnpjBase ?? "não identificado"})`;
}

/** cStat do protocolo que autoriza o uso da NF-e: 100 (autorizado) e 150 (autorizado fora de prazo). */
const USO_AUTORIZADO = new Set(["100", "150"]);

/**
 * Avisos que não impedem a importação da nota: sem assinatura digital; sem protocolo da SEFAZ, protocolo não
 * conferido ou que não autoriza o uso. O protocolo só conta como autorização quando está conferido (M1): nota
 * assinada, chNFe = Id, digVal = DigestValue da assinatura e, se o protNFe for assinado, assinatura conferida
 * pela cadeia ICP-Brasil. Não há consulta de revogação (LCR) aqui; sem protocolo conferido, o aviso manda
 * conferir na SEFAZ.
 */
export function avisosDaNFe(n: NotaFiscal): string[] {
  const avisos = n.assinatura.situacao === "AUSENTE" ? [AVISO_SEM_ASSINATURA] : [];
  if (n.protocolo.situacao === "AUSENTE") avisos.push(AVISO_SEM_PROTOCOLO);
  if (n.protocolo.situacao === "SEM_ASSINATURA_SEFAZ") avisos.push(AVISO_PROTOCOLO_SEM_ASSINATURA);
  if (n.protocolo.situacao === "NAO_CONFERIDO") avisos.push(`O protocolo da SEFAZ não foi conferido (${n.protocolo.naoConferido}): confira a chave no portal da SEFAZ antes de pagar.`);
  if (n.protocolo.situacao === "NAO_AUTORIZADA") {
    const { cStat, motivo } = n.protocolo;
    const detalhe = !cStat ? "protocolo sem cStat" : motivo ? `cStat ${cStat}: ${motivo}` : `cStat ${cStat}`;
    avisos.push(`O protocolo da SEFAZ não autoriza o uso desta NF-e (${detalhe}). Confira a situação da nota no portal da SEFAZ antes de pagar.`);
  }
  return avisos;
}

const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const DIGESTS: Record<string, string> = {
  "http://www.w3.org/2000/09/xmldsig#sha1": "SHA-1",
  "http://www.w3.org/2001/04/xmlenc#sha256": "SHA-256",
  "http://www.w3.org/2001/04/xmlenc#sha512": "SHA-512",
};
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
/** S1: o que a NF-e admite na assinatura. */
const PERFIL = {
  canonicalizacao: [C14N],
  assinatura: ["http://www.w3.org/2000/09/xmldsig#rsa-sha1", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"],
  digest: ["http://www.w3.org/2000/09/xmldsig#sha1", "http://www.w3.org/2001/04/xmlenc#sha256"],
  transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", C14N],
};
const SEM_ASSINATURA: AssinaturaNFe = { situacao: "AUSENTE", titular: "", algoritmo: "", raiz: "" };

const filhosElemento = (n: Node): Element[] => Array.from(n.childNodes).filter((c): c is Element => c.nodeType === 1);
const textoDoFilho = (e: Element, nome: string) => (filhosElemento(e).find((f) => f.localName === nome)?.textContent ?? "").trim();

const NS_NFE = "http://www.portalfiscal.inf.br/nfe";
const NS_XMLNS = "http://www.w3.org/2000/xmlns/";

/** O elemento é uma Signature do XML-DSig ou está dentro de uma. */
function naAssinatura(e: Element): boolean {
  for (let n: Node | null = e; n; n = n.parentNode) if ((n as Element).localName === "Signature" && (n as Element).namespaceURI === DSIG) return true;
  return false;
}

/**
 * F2: o leitor próprio ignora prefixos (ev:dup e dup são o mesmo elemento para ele). Todo elemento fica no
 * namespace da NF-e, menos a assinatura (XML-DSig), que só vale na Signature e dentro dela (G1); atributo só sem
 * namespace ou declaração xmlns (xml: e xsi: também são recusados: a NF-e não usa).
 */
function exigirNamespacesDaNFe(doc: Document) {
  // G4: XML de NF-e sem o xmlns (exportação de ERP) recebe a mensagem que diz o que falta
  if (doc.documentElement?.namespaceURI !== NS_NFE) throw new Error(`O XML não está no namespace da NF-e (${NS_NFE}).`);
  const foraDoPadrao = (nome: string, ns: string | null) => new Error(`A NF-e tem elemento ou atributo de outro namespace (${nome}, ${ns || "sem namespace"}): o arquivo não é aceito.`);
  for (const e of Array.from(doc.getElementsByTagName("*"))) {
    if (e.namespaceURI !== NS_NFE && !(e.namespaceURI === DSIG && naAssinatura(e))) throw foraDoPadrao(e.tagName, e.namespaceURI);
    for (const a of Array.from(e.attributes)) if (a.namespaceURI && a.namespaceURI !== NS_XMLNS) throw foraDoPadrao(a.name, a.namespaceURI);
  }
}

/** DOM do arquivo pelo parser que confere as assinaturas (xmldom): XML malformado ou com DOCTYPE é recusado. */
function lerDom(xml: string): Document {
  const falha = (m: string) => {
    throw new Error(`XML inválido: ${m}`);
  };
  const doc = new DOMParser({ errorHandler: { warning: () => undefined, error: falha, fatalError: falha } }).parseFromString(xml, "text/xml");
  if (doc.doctype) throw new Error(ERRO_DOCTYPE);
  return doc;
}

/**
 * Confere a assinatura XML-DSig do emitente: a Signature irmã do infNFe, com uma Reference para o Id do
 * infNFe, digest (SHA-1 ou SHA-256) do infNFe canonicalizado (C14N) e a assinatura RSA do SignedInfo pela
 * chave pública do certificado do KeyInfo. Devolve também o infNFe assinado (canônico), para a leitura
 * usar só o que foi assinado. Sem Signature: AUSENTE. Assinatura que não confere: erro claro.
 * Spec 13: o certificado precisa encadear até uma raiz da ICP-Brasil (ou da `confianca` passada pelos testes)
 * e toda a cadeia precisa valer na data de emissão (dhEmi).
 */
function conferirAssinatura(xml: string, doc: Document, confianca?: CadeiaConfiavel): { assinatura: AssinaturaNFe; assinado: string | null; digest?: string } {
  const infs = Array.from(doc.getElementsByTagNameNS("*", "infNFe"));
  if (infs.length !== 1) throw new Error(infs.length ? "NF-e inválida: o XML tem mais de um infNFe." : "O arquivo não é uma NF-e (XML da nota fiscal eletrônica).");
  const inf = infs[0];
  // H1: a NFe é a raiz do arquivo ou filha direta do nfeProc, com o infNFe filho direto dela
  const topo = doc.documentElement;
  // I3: o lote de envio ao SEFAZ não é o documento autorizado
  if (topo?.localName === "enviNFe") throw new Error("Envie o XML da NF-e autorizada (nfeProc) ou a NF-e; lote de envio (enviNFe) não é aceito.");
  const nfe = topo?.localName === "NFe" ? topo : topo?.localName === "nfeProc" ? filhosElemento(topo).find((e) => e.localName === "NFe") : undefined;
  if (!nfe || inf.parentNode !== nfe) throw new Error("NF-e inválida: a NFe precisa ser a raiz do arquivo ou filha direta do nfeProc, com o infNFe dentro dela.");
  const assinaturas = filhosElemento(nfe).filter((e) => e.localName === "Signature" && e.namespaceURI === DSIG);
  // B1, S4 e H1: Signature só em dois lugares, pelo pai direto (nunca por um ancestral): irmã do infNFe e filha do
  // protNFe filho direto do nfeProc
  const protocolo = topo?.localName === "nfeProc" ? protocoloNoDom(doc)?.prot : undefined;
  const foraDoLugar = Array.from(doc.getElementsByTagNameNS(DSIG, "Signature")).filter((e) => e.parentNode !== nfe && (!protocolo || e.parentNode !== protocolo));
  if (foraDoLugar.length) throw new Error("A NF-e tem assinatura digital fora do lugar (dentro do infNFe ou fora do NFe): o arquivo foi alterado e não é aceito.");
  // H2: uma Signature em cada lugar; a segunda, mesmo sem efeito, é dado que ninguém conferiu
  if (protocolo && filhosElemento(protocolo).filter((e) => e.localName === "Signature" && e.namespaceURI === DSIG).length > 1)
    throw new Error("A NF-e tem mais de uma assinatura digital no protocolo da SEFAZ: o arquivo não é aceito.");
  if (!assinaturas.length) return { assinatura: SEM_ASSINATURA, assinado: null };
  if (assinaturas.length > 1) throw new Error("A NF-e tem mais de uma assinatura digital do emitente.");
  const sig = assinaturas[0];
  const id = inf.getAttribute("Id") ?? "";
  const referencias = Array.from(sig.getElementsByTagNameNS(DSIG, "Reference"));
  const uri = referencias[0]?.getAttribute("URI") ?? "";
  if (referencias.length !== 1 || !id || uri !== `#${id}`) throw new Error(`A assinatura digital não se refere a esta nota (referência ${uri || "vazia"}, nota #${id}).`);
  // S1: perfil da assinatura da NF-e (Manual de Orientação do Contribuinte): C14N, RSA-SHA1/256, digest SHA-1/256,
  // Transforms exatamente [enveloped-signature, C14N]
  const algoritmo = (raiz: Element, nome: string) => raiz.getElementsByTagNameNS(DSIG, nome)[0]?.getAttribute("Algorithm") ?? "";
  const transforms = Array.from(referencias[0].getElementsByTagNameNS(DSIG, "Transform")).map((t) => t.getAttribute("Algorithm") ?? "");
  const foraDoPerfil = [
    !PERFIL.canonicalizacao.includes(algoritmo(sig, "CanonicalizationMethod")) && `canonicalização ${algoritmo(sig, "CanonicalizationMethod") || "ausente"}`,
    !PERFIL.assinatura.includes(algoritmo(sig, "SignatureMethod")) && `assinatura ${algoritmo(sig, "SignatureMethod") || "ausente"}`,
    !PERFIL.digest.includes(algoritmo(referencias[0], "DigestMethod")) && `digest ${algoritmo(referencias[0], "DigestMethod") || "ausente"}`,
    transforms.join(" ") !== PERFIL.transforms.join(" ") && `transforms ${transforms.join(", ") || "ausentes"}`,
  ].filter(Boolean);
  if (foraDoPerfil.length) throw new Error(`A assinatura digital da NF-e não segue o padrão da NF-e (${foraDoPerfil.join("; ")}).`);
  const certificados = Array.from(sig.getElementsByTagNameNS(DSIG, "X509Certificate")).map((c) => (c.textContent ?? "").replace(/\s+/g, ""));
  if (!certificados[0]) throw new Error("A assinatura digital da NF-e não traz o certificado do emitente (X509Certificate).");
  let certificado: X509Certificate;
  let extras: X509Certificate[];
  try {
    [certificado, ...extras] = certificados.map((b) => new X509Certificate(Buffer.from(b, "base64")));
  } catch {
    throw new Error("O certificado da assinatura digital da NF-e não pôde ser lido.");
  }
  const verificador = new SignedXml({ publicCert: certificado.toString() });
  verificador.loadSignature(sig);
  let confere: boolean;
  try {
    confere = verificador.checkSignature(xml);
  } catch (e) {
    const m = (e as Error).message;
    if (m.startsWith("invalid signature")) throw new Error("A assinatura digital da NF-e é inválida: não foi feita com o certificado que acompanha a nota.");
    if (m.includes("is not supported")) throw new Error(`A assinatura digital da NF-e usa um algoritmo não aceito (${m}).`);
    throw new Error(`A assinatura digital da NF-e não pôde ser conferida: ${m}`);
  }
  if (!confere) throw new Error("A assinatura digital da NF-e não confere: o conteúdo da nota foi alterado depois de assinado.");
  const metodo = referencias[0].getElementsByTagNameNS(DSIG, "DigestMethod")[0]?.getAttribute("Algorithm") ?? "";
  const dataEmissao = inf.getElementsByTagNameNS("*", "dhEmi")[0]?.textContent || inf.getElementsByTagNameNS("*", "dEmi")[0]?.textContent || "";
  const emissao = new Date(dataEmissao.trim());
  if (Number.isNaN(emissao.getTime())) throw new Error("NF-e sem data de emissão (dhEmi): não dá para conferir a validade do certificado.");
  const { raiz } = conferirCadeia(certificado, extras, emissao, confianca ?? cadeiaIcpBrasil());
  // B6: o titular do certificado é o emitente da nota (CNPJ ou CPF)
  const emit = inf.getElementsByTagNameNS("*", "emit")[0];
  const doEmitente = ((emit?.getElementsByTagNameNS("*", "CNPJ")[0] ?? emit?.getElementsByTagNameNS("*", "CPF")[0])?.textContent ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  const doCertificado = documentoDoCertificado(certificado);
  if (!doCertificado) throw new Error("O certificado da assinatura digital da NF-e não identifica o CNPJ ou CPF do titular (OID 2.16.76.1.3.3 ou 2.16.76.1.3.1, ou o CN no formato NOME:documento).");
  // N1: CNPJ compara a base de 8 posições (filial assinada com o e-CNPJ da matriz, como a rejeição 213 da SEFAZ); CPF, inteiro
  const mesmoTitular = doCertificado.length === 14 && doEmitente.length === 14 ? doCertificado.slice(0, 8) === doEmitente.slice(0, 8) : doCertificado === doEmitente;
  if (!mesmoTitular) throw new Error(`A assinatura digital da NF-e é de outro titular: o certificado é do CNPJ/CPF ${doCertificado} e o emitente da nota é ${doEmitente || "vazio"}.`);
  return {
    assinatura: { situacao: "VALIDA", titular: certificado.subject.replace(/\n/g, ", "), algoritmo: DIGESTS[metodo] ?? metodo, raiz },
    assinado: verificador.getSignedReferences()[0] ?? null,
    digest: (referencias[0].getElementsByTagNameNS(DSIG, "DigestValue")[0]?.textContent ?? "").replace(/\s+/g, ""),
  };
}

type ConferenciaDoProtocolo =
  | { situacao: "SEM_ASSINATURA_SEFAZ" }
  | { situacao: "AUTORIZADA"; autorizadora: { cnpjBase: string; nome: string } }
  | { situacao: "NAO_CONFERIDO"; motivo: string };

/** CNPJ do titular do certificado do protocolo: OID ICP-Brasil, CN "NOME:CNPJ" ou serialNumber do subject (SSL EV). */
function cnpjDoCertificadoDoProtocolo(c: X509Certificate): string {
  return documentoDoCertificado(c) ?? /^serialNumber=([0-9A-Z]{14})$/m.exec(c.subject)?.[1] ?? "";
}

/**
 * M1: liga o protocolo (protNFe filho do nfeProc) à nota assinada: digVal = DigestValue da assinatura da nota.
 * Sem Signature no protNFe: protocolo informado no arquivo (SEM_ASSINATURA_SEFAZ). Com Signature: Reference
 * para o infProt, perfil da NF-e, assinatura, cadeia ICP-Brasil na data de recebimento e titular que é
 * autorizadora da NF-e (base do CNPJ na lista de AUTORIZADORAS_NFE); certificado da base do CNPJ do emitente
 * nunca vale.
 */
function conferirProtocolo(xml: string, doc: Document, { prot, inf }: ProtocoloNoDom, digestDaNota: string | undefined, confianca: CadeiaConfiavel): ConferenciaDoProtocolo {
  const naoConferido = (motivo: string): ConferenciaDoProtocolo => ({ situacao: "NAO_CONFERIDO", motivo });
  if (!digestDaNota) return naoConferido("a nota não tem assinatura digital");
  const digVal = textoDoFilho(inf, "digVal").replace(/\s+/g, "");
  if (digVal !== digestDaNota) return naoConferido("o digVal do protocolo não é o digest da assinatura da nota");
  const sig = filhosElemento(prot).find((e) => e.localName === "Signature" && e.namespaceURI === DSIG);
  if (!sig) return { situacao: "SEM_ASSINATURA_SEFAZ" };
  let titular: X509Certificate;
  try {
    const id = inf.getAttribute("Id") ?? "";
    const referencias = Array.from(sig.getElementsByTagNameNS(DSIG, "Reference"));
    if (referencias.length !== 1 || !id || referencias[0].getAttribute("URI") !== `#${id}`) throw new Error("a assinatura não se refere ao infProt");
    const algoritmo = (raiz: Element, nome: string) => raiz.getElementsByTagNameNS(DSIG, nome)[0]?.getAttribute("Algorithm") ?? "";
    const transforms = Array.from(referencias[0].getElementsByTagNameNS(DSIG, "Transform")).map((t) => t.getAttribute("Algorithm") ?? "");
    if (
      !PERFIL.canonicalizacao.includes(algoritmo(sig, "CanonicalizationMethod")) ||
      !PERFIL.assinatura.includes(algoritmo(sig, "SignatureMethod")) ||
      !PERFIL.digest.includes(algoritmo(referencias[0], "DigestMethod")) ||
      transforms.join(" ") !== PERFIL.transforms.join(" ")
    )
      throw new Error("fora do perfil de assinatura");
    const certificados = Array.from(sig.getElementsByTagNameNS(DSIG, "X509Certificate")).map((c) => new X509Certificate(Buffer.from((c.textContent ?? "").replace(/\s+/g, ""), "base64")));
    if (!certificados.length) throw new Error("sem certificado");
    const verificador = new SignedXml({ publicCert: certificados[0].toString() });
    verificador.loadSignature(sig);
    if (!verificador.checkSignature(xml)) throw new Error("o conteúdo do protocolo foi alterado");
    const recebimento = new Date(textoDoFilho(inf, "dhRecbto"));
    conferirCadeia(certificados[0], certificados.slice(1), Number.isNaN(recebimento.getTime()) ? new Date() : recebimento, confianca);
    titular = certificados[0];
  } catch (e) {
    return naoConferido(`a assinatura do protocolo não confere: ${(e as Error).message}`);
  }
  const cnpj = cnpjDoCertificadoDoProtocolo(titular);
  if (!cnpj) return naoConferido("o certificado do protocolo não identifica o CNPJ do titular");
  const emit = doc.getElementsByTagNameNS("*", "emit")[0];
  const doEmitente = (emit?.getElementsByTagNameNS("*", "CNPJ")[0]?.textContent ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (doEmitente.length === 14 && cnpj.slice(0, 8) === doEmitente.slice(0, 8)) return naoConferido(`o protocolo foi assinado com certificado do próprio emitente (CNPJ ${cnpj})`);
  const autorizadora = autorizadoraDoCnpj(cnpj);
  if (!autorizadora) return naoConferido(`o certificado do protocolo não é de uma autorizadora da NF-e (CNPJ ${cnpj})`);
  return { situacao: "AUTORIZADA", autorizadora: { cnpjBase: autorizadora.cnpjBase, nome: autorizadora.nome } };
}

/** S4: o protocolo que vale é o protNFe filho do nfeProc (raiz do arquivo), com o infProt dele. */
interface ProtocoloNoDom {
  prot: Element;
  inf: Element;
}

function protocoloNoDom(doc: Document): ProtocoloNoDom | undefined {
  const proc = doc.documentElement;
  const prots = proc?.localName === "nfeProc" ? filhosElemento(proc).filter((e) => e.localName === "protNFe") : [];
  const infs = prots.flatMap((p) => filhosElemento(p).filter((e) => e.localName === "infProt"));
  // F2: um protocolo só; outro antes do verdadeiro (assinado ou não) seria o que o Prumo lê
  if (prots.length > 1 || infs.length > 1) throw new Error("A NF-e tem mais de um protocolo da SEFAZ (protNFe ou infProt): o arquivo não é aceito.");
  return prots[0] && infs[0] ? { prot: prots[0], inf: infs[0] } : undefined;
}

/**
 * Spec 13: protocolo de autorização da SEFAZ. R9: cStat, nProt e xMotivo vêm do mesmo DOM em que a assinatura
 * do protocolo é conferida, nunca do leitor próprio. M1: cStat de uso autorizado só fica AUTORIZADA se conferir
 * com a nota e for de autorizadora.
 */
function protocoloDaNota(xml: string, doc: Document, p: ProtocoloNoDom | undefined, digestDaNota: string | undefined, confianca: CadeiaConfiavel): ProtocoloNFe {
  if (!p) return { situacao: "AUSENTE", cStat: "", motivo: "", numero: "" };
  const cStat = textoDoFilho(p.inf, "cStat");
  const lido = { cStat, motivo: textoDoFilho(p.inf, "xMotivo"), numero: textoDoFilho(p.inf, "nProt") };
  if (!USO_AUTORIZADO.has(cStat)) return { situacao: "NAO_AUTORIZADA", ...lido };
  const r = conferirProtocolo(xml, doc, p, digestDaNota, confianca);
  if (r.situacao === "NAO_CONFERIDO") return { situacao: "NAO_CONFERIDO", ...lido, naoConferido: r.motivo };
  return r.situacao === "AUTORIZADA" ? { situacao: "AUTORIZADA", ...lido, autorizadora: r.autorizadora } : { situacao: r.situacao, ...lido };
}

/** Confere a assinatura XML-DSig do infNFe; erro quando não confere, AUSENTE quando a nota não é assinada. */
export function validarAssinaturaNFe(xml: string, opcoes: OpcoesNFe = {}): AssinaturaNFe {
  exigirTamanhoXml(xml.length);
  return conferirAssinatura(xml, lerDom(xml), opcoes.confianca).assinatura;
}

/** Impostos que a alíquota de compra credita, pelos nomes dos componentes ("ICMS a recuperar" → ICMS). */
export function impostosComCredito(aliquota: { kind: string; components: { name: string }[] } | null | undefined): ImpostoCreditavel[] {
  if (!aliquota || aliquota.kind !== "PURCHASES") return [];
  const nomes = aliquota.components.map((c) => c.name.toUpperCase());
  return IMPOSTOS_DA_ALIQUOTA.filter((imposto) => nomes.some((n) => new RegExp(`\\b${imposto}\\b`).test(n)));
}

export interface NotaFiscal {
  /** chave de acesso, 44 dígitos */
  chave: string;
  numero: string;
  serie: string;
  emissao: Date;
  emitente: { documento: string; tipo: "CNPJ" | "CPF"; nome: string };
  itens: ItemNFe[];
  totais: {
    nota: number;
    produtos: number;
    desconto: number;
    icms: number;
    ipi: number;
    pis: number;
    cofins: number;
    /** spec 13: parcelas que compõem o vNF */
    frete: number;
    seguro: number;
    outros: number;
    st: number;
    fcpSt: number;
    ii: number;
    ipiDevol: number;
    icmsDesonerado: number;
  };
  duplicatas: { numero: string; vencimento: Date; valor: number }[];
  /** spec 13 */
  assinatura: AssinaturaNFe;
  protocolo: ProtocoloNFe;
}

/** Dígito verificador da chave de acesso: módulo 11, pesos 2 a 9 da direita para a esquerda (CNPJ alfanumérico: ASCII − 48). */
export function dvChaveNFe(chave43: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += (chave43.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const FORMATO_CHAVE = /^\d{6}[0-9A-Z]{14}\d{24}$/;

function impostosDoItem(det: NoXml): ItemNFe["impostos"] {
  const imposto = achar(det, "imposto");
  const grupo = (nome: string) => achar(imposto, nome)?.filhos[0];
  const icms = grupo("ICMS");
  return {
    // Simples Nacional: o crédito é o vCredICMSSN; regime normal: o vICMS próprio (sem ST)
    icms: centavos(textoDe(icms, "vCredICMSSN") || textoDe(icms, "vICMS")),
    // S3: ICMS destacado na operação (fora da base do crédito de PIS/COFINS, Lei 14.592/2023); Simples Nacional não destaca
    icmsDestacado: textoDe(icms, "vCredICMSSN") ? 0 : centavos(textoDe(icms, "vICMS")),
    pis: centavos(textoDe(grupo("PIS"), "vPIS")),
    cofins: centavos(textoDe(grupo("COFINS"), "vCOFINS")),
    ipi: centavos(textoDe(achar(achar(imposto, "IPI"), "IPITrib"), "vIPI")),
  };
}

/** Quantos elementos com esse nome há na árvore (inclusive um dentro do outro). */
function contar(no: NoXml, nome: string): number {
  return no.filhos.reduce((s, f) => s + (f.nome === nome ? 1 : 0) + contar(f, nome), 0);
}

/**
 * Estrutura obrigatória do modelo 55 (spec 13): chave com DV módulo 11, igual ao Id e à do protocolo, do
 * emitente e do modelo 55; emitente com CNPJ/CPF válido e nome; itens com descrição e quantidade; vProd e
 * vDesc iguais à soma dos itens (que compõem o total) e vNF = vProd − vDesc − vICMSDeson (só dos itens com
 * indDeduzDeson = 1, NT 2023.004) + vST + vFCPST +
 * vFrete + vSeg + vOutro + vII + vIPI + vIPIDevol (+ vServ da nota conjugada), com 1 centavo de folga.
 */
function problemasDaEstrutura(n: NotaFiscal, inf: NoXml, chaveProtocolo: string): string[] {
  const p: string[] = [];
  if (dvChaveNFe(n.chave.slice(0, 43)) !== Number(n.chave[43])) p.push(`o dígito verificador da chave de acesso não confere (chave ${n.chave})`);
  if (chaveProtocolo && chaveProtocolo !== n.chave) p.push(`a chave do protocolo (${chaveProtocolo}) é diferente da chave da nota (${n.chave})`);
  const modelo = textoDe(achar(inf, "ide"), "mod") || n.chave.slice(20, 22);
  if (modelo !== "55" || n.chave.slice(20, 22) !== "55") p.push(`a nota é do modelo ${modelo !== "55" ? modelo : n.chave.slice(20, 22)}; só o modelo 55 é aceito`);
  const doc = n.emitente.documento.toUpperCase();
  if (!(n.emitente.tipo === "CNPJ" ? validarCnpj(doc) : validarCpf(doc))) p.push(`CNPJ ou CPF do emitente inválido (${doc || "vazio"})`);
  else if (n.chave.slice(6, 20) !== doc.padStart(14, "0")) p.push(`a chave de acesso não é do emitente da nota (${n.emitente.tipo} ${doc})`);
  if (!n.emitente.nome) p.push("emitente sem nome (xNome)");
  else if (n.emitente.nome.length > LIMITES.nomeNFe) p.push(`nome do emitente (xNome) com mais de ${LIMITES.nomeNFe} caracteres`); // spec 14 (F7): o XSD limita a 60
  n.itens.forEach((i, k) => {
    if (!i.descricao) p.push(`o item ${k + 1} não tem descrição (xProd)`);
    if (!(i.quantidade > 0)) p.push(`o item ${k + 1} tem quantidade zero (qCom)`);
  });
  const compoem = acharTodos(inf, "det").map((d) => textoDe(achar(d, "prod") ?? d, "indTot") !== "0");
  const somaItens = (campo: "valor" | "desconto") => n.itens.reduce((s, i, k) => s + (compoem[k] ? i[campo] : 0), 0);
  const t = n.totais;
  if (somaItens("valor") !== t.produtos) p.push(`a soma dos produtos dos itens (${formatBRL(somaItens("valor"))}) é diferente do total de produtos da nota (${formatBRL(t.produtos)})`);
  if (somaItens("desconto") !== t.desconto) p.push(`a soma dos descontos dos itens (${formatBRL(somaItens("desconto"))}) é diferente do desconto da nota (${formatBRL(t.desconto)})`);
  const servicos = centavos(textoDe(achar(inf, "ISSQNtot"), "vServ"));
  // B2 (NT 2023.004): só o vICMSDeson dos itens com indDeduzDeson = 1 sai do valor da nota
  const deduzido = acharTodos(inf, "det").reduce((s, d) => {
    const icms = achar(achar(d, "imposto"), "ICMS")?.filhos[0];
    return s + (textoDe(icms, "indDeduzDeson") === "1" ? centavos(textoDe(icms, "vICMSDeson")) : 0);
  }, 0);
  const esperado = t.produtos - t.desconto - deduzido + t.st + t.fcpSt + t.frete + t.seguro + t.outros + t.ii + t.ipi + t.ipiDevol + servicos;
  if (Math.abs(esperado - t.nota) > 1) p.push(`o total da nota (${formatBRL(t.nota)}) não fecha com produtos − descontos + IPI, ST, frete, seguro e outras despesas (${formatBRL(esperado)})`);
  return p;
}

/** Lê os campos da NF-e. Erro claro quando o arquivo não é uma NF-e, quando a assinatura não confere ou a estrutura não fecha. */
export function lerNFe(xml: string, opcoes: OpcoesNFe = {}): NotaFiscal {
  exigirTamanhoXml(xml.length);
  let raiz: NoXml;
  try {
    raiz = lerXml(xml);
  } catch (e) {
    if (!pareceNFe(xml)) throw new Error("O arquivo não é uma NF-e (XML da nota fiscal eletrônica).");
    throw e;
  }
  const quantos = contar(raiz, "infNFe");
  if (!quantos) throw new Error("O arquivo não é uma NF-e (XML da nota fiscal eletrônica).");
  if (quantos > 1) throw new Error("NF-e inválida: o XML tem mais de um infNFe.");
  // spec 13: com assinatura, os dados vêm do infNFe que foi assinado (canônico), não do resto do arquivo
  const doc = lerDom(xml);
  exigirNamespacesDaNFe(doc);
  const { assinatura, assinado, digest } = conferirAssinatura(xml, doc, opcoes.confianca);
  const noDom = protocoloNoDom(doc);
  const inf = assinado ? achar(lerXml(assinado), "infNFe") : achar(raiz, "infNFe");
  if (!inf) throw new Error("O arquivo não é uma NF-e (XML da nota fiscal eletrônica).");
  const ide = achar(inf, "ide");
  const emit = achar(inf, "emit");
  const tot = achar(inf, "ICMSTot");
  // B8: a chave é sempre a do Id (NFe + 44 posições); a chNFe do protocolo é conferida contra ela
  const id = inf.atributos.Id ?? "";
  if (!/^NFe/.test(id) || !FORMATO_CHAVE.test(id.slice(3))) throw new Error(`NF-e inválida: o infNFe precisa do atributo Id no formato "NFe" + 44 posições (veio "${id}").`);
  const chave = id.slice(3);
  const emissao = parseDate(textoDe(ide, "dhEmi") || textoDe(ide, "dEmi"));
  if (!emit || !emissao || !tot) throw new Error("NF-e incompleta: faltam emitente, data de emissão ou totais.");
  const cnpj = textoDe(emit, "CNPJ");
  const itens = acharTodos(inf, "det").map((d) => {
    const p = achar(d, "prod") ?? d;
    return {
      descricao: textoDe(p, "xProd"),
      ncm: textoDe(p, "NCM"),
      quantidade: numero(textoDe(p, "qCom")),
      valorUnitario: centavos(textoDe(p, "vUnCom")),
      valor: centavos(textoDe(p, "vProd")),
      desconto: centavos(textoDe(p, "vDesc")),
      frete: centavos(textoDe(p, "vFrete")),
      seguro: centavos(textoDe(p, "vSeg")),
      outros: centavos(textoDe(p, "vOutro")),
      impostos: impostosDoItem(d),
    };
  });
  if (!itens.length) throw new Error("NF-e sem itens.");
  const total = (campo: string) => centavos(textoDe(tot, campo));
  const nota: NotaFiscal = {
    chave,
    numero: textoDe(ide, "nNF"),
    serie: textoDe(ide, "serie"),
    emissao,
    emitente: { documento: cnpj || textoDe(emit, "CPF"), tipo: cnpj ? "CNPJ" : "CPF", nome: textoDe(emit, "xNome") },
    itens,
    totais: {
      nota: total("vNF"),
      produtos: total("vProd"),
      desconto: total("vDesc"),
      icms: total("vICMS"),
      ipi: total("vIPI"),
      pis: total("vPIS"),
      cofins: total("vCOFINS"),
      frete: total("vFrete"),
      seguro: total("vSeg"),
      outros: total("vOutro"),
      st: total("vST"),
      fcpSt: total("vFCPST"),
      ii: total("vII"),
      ipiDevol: total("vIPIDevol"),
      icmsDesonerado: total("vICMSDeson"),
    },
    duplicatas: acharTodos(achar(inf, "cobr"), "dup")
      .map((d) => ({ numero: textoDe(d, "nDup"), vencimento: parseDate(textoDe(d, "dVenc")), valor: centavos(textoDe(d, "vDup")) }))
      .filter((d): d is { numero: string; vencimento: Date; valor: number } => !!d.vencimento),
    assinatura,
    protocolo: protocoloDaNota(xml, doc, noDom, digest, opcoes.confianca ?? cadeiaIcpBrasil()),
  };
  const problemas = problemasDaEstrutura(nota, inf, noDom ? textoDoFilho(noDom.inf, "chNFe") : "");
  if (problemas.length) throw new Error(`NF-e com estrutura inválida: ${problemas.join("; ")}.`);
  return nota;
}

export interface LinhaNFe {
  descricao: string;
  quantidade: number;
  precoUnitario: number;
  /** spec 13: linha do imposto recuperável (vai para a conta de ativo do crédito) */
  credito?: ImpostoCreditavel;
}

const qtdTexto = (q: number) => q.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
const DO_IMPOSTO: Record<ImpostoCreditavel, keyof ItemNFe["impostos"]> = { ICMS: "icms", PIS: "pis", COFINS: "cofins", IPI: "ipi" };

/**
 * Linhas da conta a pagar (sem imposto destacado: o total é o da nota). Cada item entra pelo valor
 * líquido (vProd − vDesc); se ele não divide em centavos exatos pela quantidade, vira quantidade 1
 * com a quantidade na descrição. Spec 13: com crédito (ICMS, PIS, COFINS; IPI da empresa industrial, que sai da linha de acréscimos), o imposto recuperável de cada
 * item sai do valor dele e entra numa linha por imposto, que vai para a conta de ativo do crédito.
 * A diferença até o total da nota (IPI, frete, seguro, outras) entra numa linha própria; diferença
 * negativa reduz a maior linha de item.
 */
/** Spec 13 (S3): o que a nota credita: ICMS destacado e os percentuais de PIS e COFINS do comprador (0 = sem crédito). */
export interface CreditoDaNota {
  icms: boolean;
  pis: number;
  cofins: number;
  /** S9: empresa industrial, com o IPI da compra recuperável (ausente = não) */
  ipi?: boolean;
}

/** Percentuais padrão do crédito no regime não cumulativo (Leis 10.637/2002 e 10.833/2003). */
export const PIS_NAO_CUMULATIVO = 1.65;
export const COFINS_NAO_CUMULATIVO = 7.6;
export const SEM_CREDITO: CreditoDaNota = { icms: false, pis: 0, cofins: 0 };

/**
 * Crédito pela alíquota de compra e pelo regime de PIS/COFINS da empresa (S3). ICMS: o destacado na nota.
 * PIS e COFINS: não é o vPIS/vCOFINS do fornecedor, e sim o percentual do comprador no regime não cumulativo,
 * o do componente da alíquota (padrão 1,65% e 7,6% quando o componente tem taxa 0). Regime cumulativo: sem
 * crédito de PIS/COFINS. S9: empresa industrial (IPI recuperável) credita o IPI destacado na compra com
 * alíquota de compra com crédito (S10: "Compras sem crédito", sem alíquota ou "nenhuma" não creditam nada).
 */
export function creditoDaAliquota(aliquota: { kind: string; components: { name: string; rate: number }[] } | null | undefined, regime = "NAO_CUMULATIVO", ipiRecuperavel = false): CreditoDaNota {
  const impostos = impostosComCredito(aliquota);
  const taxa = (imposto: "PIS" | "COFINS", padrao: number) => {
    if (regime === "CUMULATIVO" || !impostos.includes(imposto)) return 0;
    const c = aliquota!.components.find((x) => new RegExp(`\\b${imposto}\\b`).test(x.name.toUpperCase()));
    return c && c.rate > 0 ? c.rate : padrao;
  };
  return { icms: impostos.includes("ICMS"), pis: taxa("PIS", PIS_NAO_CUMULATIVO), cofins: taxa("COFINS", COFINS_NAO_CUMULATIVO), ipi: ipiRecuperavel && impostos.length > 0 };
}

/** Impostos que a nota credita, na ordem das linhas. */
export const impostosDoCredito = (c: CreditoDaNota): ImpostoCreditavel[] =>
  IMPOSTOS_CREDITAVEIS.filter((i) => (i === "ICMS" ? c.icms : i === "IPI" ? !!c.ipi : c[i === "PIS" ? "pis" : "cofins"] > 0));

/**
 * Crédito de cada imposto no item: ICMS da nota; PIS e COFINS pelo percentual sobre o custo de aquisição do
 * item (S7, S9): valor − desconto + IPI não recuperável + frete + seguro + outras despesas − ICMS destacado.
 * Fontes: Leis 10.637/2002 e 10.833/2003, art. 3º (crédito sobre bens adquiridos, pelo custo de aquisição, que
 * inclui o IPI não recuperável e as despesas acessórias da compra) e Lei 14.592/2023 (o ICMS destacado sai da
 * base do crédito). IPI recuperável (empresa industrial, S9): vira crédito e sai da base.
 */
function creditoDoItem(i: ItemNFe, c: CreditoDaNota): Record<ImpostoCreditavel, number> {
  const ipi = c.ipi ? i.impostos.ipi : 0;
  const base = Math.max(0, i.valor - i.desconto + i.impostos.ipi - ipi + i.frete + i.seguro + i.outros - i.impostos.icmsDestacado);
  return { ICMS: c.icms ? i.impostos.icms : 0, PIS: Math.round((base * c.pis) / 100), COFINS: Math.round((base * c.cofins) / 100), IPI: ipi };
}

export function linhasDaNFe(n: NotaFiscal, credito: CreditoDaNota = SEM_CREDITO): LinhaNFe[] {
  const credita = impostosDoCredito(credito);
  const porItem = n.itens.map((i) => creditoDoItem(i, credito));
  const linhas: LinhaNFe[] = n.itens.map((i, k) => {
    // o IPI não está no vProd: o crédito dele sai da linha de acréscimos (a diferença até o vNF)
    const liquido = i.valor - i.desconto - credita.reduce((s, c) => s + (c === "IPI" ? 0 : porItem[k][c]), 0);
    const unit = i.quantidade > 0 ? Math.round(liquido / i.quantidade) : liquido;
    if (i.quantidade > 0 && Math.round(unit * i.quantidade) === liquido) return { descricao: i.descricao, quantidade: i.quantidade, precoUnitario: unit };
    return { descricao: `${i.descricao} (${qtdTexto(i.quantidade)} × ${formatBRL(i.valorUnitario)})`, quantidade: 1, precoUnitario: liquido };
  });
  const itens = linhas.length;
  for (const c of credita) {
    const valor = porItem.reduce((s, x) => s + x[c], 0);
    if (valor > 0) linhas.push({ descricao: `${c} a recuperar da NF-e ${n.numero}`, quantidade: 1, precoUnitario: valor, credito: c });
  }
  const soma = linhas.reduce((s, l) => s + Math.round(l.quantidade * l.precoUnitario), 0);
  const diferenca = n.totais.nota - soma;
  const acrescimos = credito.ipi ? "Frete, seguro e outros acréscimos da nota" : "IPI, frete e outros acréscimos da nota";
  if (diferenca > 0) linhas.push({ descricao: acrescimos, quantidade: 1, precoUnitario: diferenca });
  else if (diferenca < 0) {
    const valorDe = (l: LinhaNFe) => l.quantidade * l.precoUnitario;
    const maior = linhas.slice(0, itens).reduce((a, l, i) => (valorDe(l) > valorDe(linhas[a]) ? i : a), 0);
    const l = linhas[maior];
    const valor = Math.round(valorDe(l)) + diferenca;
    linhas[maior] = { descricao: l.quantidade === 1 ? l.descricao : `${l.descricao} (${qtdTexto(l.quantidade)} un.)`, quantidade: 1, precoUnitario: valor };
  }
  return linhas;
}

/**
 * Spec 13 (N3): rateio do crédito de cada imposto entre as contas da nota (entrada/à vista e parcelas):
 * valor da conta ÷ total (o vNF), arredondado para baixo; o resíduo de centavos vai, um a um, para as contas
 * com maior fração que ainda têm folga (crédito da conta abaixo do valor dela). O limite por conta é só trava:
 * nada é descartado; se o crédito não couber nas contas, erro.
 */
export function ratearCreditos(creditos: Partial<Record<ImpostoCreditavel, number>>, valores: number[], total: number): Partial<Record<ImpostoCreditavel, number>>[] {
  const out = valores.map(() => ({}) as Partial<Record<ImpostoCreditavel, number>>);
  const usado = valores.map(() => 0);
  for (const imposto of IMPOSTOS_CREDITAVEIS) {
    const valor = creditos[imposto];
    if (valor === undefined) continue;
    const exato = valores.map((v) => (total ? (valor * v) / total : 0));
    const partes = exato.map((x, i) => Math.min(Math.floor(x), valores[i] - usado[i]));
    let resto = valor - partes.reduce((s, p) => s + p, 0);
    const ordem = exato.map((x, i) => ({ i, fracao: x - Math.floor(x) })).sort((a, b) => b.fracao - a.fracao);
    while (resto > 0) {
      const comFolga = ordem.find(({ i }) => usado[i] + partes[i] < valores[i]);
      if (!comFolga) throw new Error("O crédito de impostos da NF-e não cabe nas contas da nota.");
      partes[comFolga.i]++;
      resto--;
      ordem.push(ordem.splice(ordem.indexOf(comFolga), 1)[0]);
    }
    partes.forEach((p, i) => {
      out[i][imposto] = p;
      usado[i] += p;
    });
  }
  return out;
}
