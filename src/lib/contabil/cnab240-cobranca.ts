// Cobrança por boleto em CNAB 240 (spec 13, Z2). Remessa: header de arquivo, header de lote
// (operação R, serviço 01), segmentos P (título) e Q (pagador) por boleto, trailer de lote e de
// arquivo. Retorno: segmentos T (título, tarifa, motivos) e U (valores e datas). Cada linha tem 240
// bytes. A base é o padrão FEBRABAN; cada banco aceito muda os campos que o manual de cobrança
// dele manda (fontes na rubrica da spec 13, frente A):
//   001 Banco do Brasil  "Particularidades BB Leiaute CNAB 240" (ago/2017)
//   033 Santander        "Layout FEBRABAN 240 Posições – Cobrança" H7817 v2.7 (set/2017)
//   104 Caixa            "Leiaute de Arquivo Eletrônico Padrão CNAB 240 – SIGCB" (fev/2024)
//   237 Bradesco         "Manual de Procedimentos Operacionais para Troca de Arquivos 240 Posições" v04 (dez/2024)
//   341 Itaú             "Cobrança Bancária – Layout de Arquivos FEBRABAN 240" (jan/2017)
// Os campos de posição fixa usam `alfa` e `num`, e a data de geração `partesSP` (C5), da remessa de pagamentos (cnab240.ts).
import { alfa, num, partesSP } from "./cnab240";
import { modulo10 } from "./boleto";
import { validarCnpj, validarCpf } from "./contatos";

const digitos = (s: string) => (s ?? "").replace(/\D/g, "");
const FIM = "\r\n";
const bytes = (s: string) => new TextEncoder().encode(s).length;
/** CPF ou CNPJ só com letras e números, em maiúsculas (o CNPJ pode ser alfanumérico, v11.0). */
const docLimpo = (s: string) => (s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
/** CNPJ alfanumérico: 14 posições com alguma letra. */
const ehAlfanumerico = (doc: string) => docLimpo(doc).length === 14 && /[A-Z]/.test(docLimpo(doc));
/** F3: CPF ou CNPJ (numérico ou alfanumérico) com os dígitos verificadores certos. */
const documentoValido = (doc: string) => validarCpf(doc) || validarCnpj(doc);
/** Datas de calendário (vencimento, emissão) gravadas ao meio-dia UTC. */
const ddmmaaaa = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCMonth() + 1).padStart(2, "0")}${d.getUTCFullYear()}`;

/** "1234-5" → ["1234", "5"]; sem hífen, o dígito fica em branco (agência) ou é o último algarismo (conta). */
function numeroEDigito(s: string, comDigito: boolean): [string, string] {
  const t = (s ?? "").trim();
  const m = /^(.*?)[-\s]([0-9xX])$/.exec(t);
  if (m) return [digitos(m[1]), m[2].toUpperCase()];
  const d = digitos(t);
  return comDigito && d.length > 1 ? [d.slice(0, -1), d.slice(-1)] : [d, " "];
}

/** Linha de 240 posições preenchida pelas posições do manual (1-based, inclusivas). */
class Linha {
  private l = Array.from({ length: 240 }, () => " ");
  put(de: number, ate: number, valor: string): this {
    if (valor.length !== ate - de + 1) throw new Error(`Campo ${de}-${ate} com ${valor.length} posições.`);
    for (let i = 0; i < valor.length; i++) this.l[de - 1 + i] = valor[i];
    return this;
  }
  toString() {
    return this.l.join("");
  }
}

export interface BeneficiarioCobranca {
  nome: string;
  cnpj: string;
  banco: string;
  agencia: string;
  conta: string;
  convenio: string;
  carteira: string;
  /** variação da carteira (Banco do Brasil) */
  variacao: string;
}

export interface PagadorCobranca {
  nome: string;
  documento: string;
  endereco: string;
  bairro: string;
  cep: string;
  cidade: string;
  uf: string;
}

export type MovimentoRemessa = "ENTRADA" | "BAIXA";
const MOVIMENTO: Record<MovimentoRemessa, string> = { ENTRADA: "01", BAIXA: "02" };

export interface TituloRemessa {
  movimento: MovimentoRemessa;
  /** nosso número do banco, sem o DV */
  nossoNumero: string;
  /** DV do nosso número (vazio no banco que não usa) */
  dvNossoNumero: string;
  /** número da fatura */
  seuNumero: string;
  vencimento: Date;
  emissao: Date;
  /** centavos */
  valor: number;
  pagador: PagadorCobranca;
}

export interface RemessaCobrancaInput {
  /** NSA: número sequencial do arquivo */
  numero: number;
  geradoEm: Date;
  titulos: TituloRemessa[];
}

/** O que falta para o banco registrar o título (dados do pagador); vazio = pode ir. */
export function faltasPagador(p: PagadorCobranca): string[] {
  const f: string[] = [];
  if (!p.nome.trim()) f.push("nome do pagador");
  if (!documentoValido(p.documento)) f.push("CPF ou CNPJ do pagador");
  if (!p.endereco.trim()) f.push("endereço do pagador");
  if (digitos(p.cep).length !== 8) f.push("CEP do pagador");
  if (!p.cidade.trim()) f.push("cidade do pagador");
  if (!/^[A-Za-z]{2}$/.test(p.uf.trim())) f.push("UF do pagador");
  return f;
}

/**
 * Número de inscrição com n posições. CPF e CNPJ numéricos saem como sempre (zeros à esquerda), como
 * pedem os manuais dos 5 bancos. O CNPJ alfanumérico sai como a G006 da FEBRABAN v11.0 manda
 * (p. 196): maiúsculas e dígitos, sem pontuação, da esquerda para a direita, brancos à direita
 * (campo alfanumérico, p. 17), na mesma posição e tamanho (histórico da v11.0, p. 252).
 */
export function inscricaoCnab(doc: string, n: number): string {
  const d = docLimpo(doc);
  if (!/[A-Z]/.test(d)) return num(d, n);
  if (d.length > n) throw new Error(`Inscrição "${doc}" não cabe em ${n} posições do arquivo.`);
  return d.padEnd(n, " ");
}
/** Tipo de inscrição: 2 = CNPJ (numérico ou alfanumérico), 1 = CPF. */
export function tipoInscricaoCnab(doc: string): string {
  return docLimpo(doc).length === 14 ? "2" : "1";
}
/**
 * O que falta no pagador para o layout do banco: além do cadastro, o banco cujo manual ainda pede
 * inscrição numérica não recebe pagador com CNPJ alfanumérico.
 */
export function faltasPagadorNoBanco(p: PagadorCobranca, banco: string): string[] {
  const f = faltasPagador(p);
  const layout = LAYOUTS[digitos(banco)];
  if (layout && !layout.inscricaoAlfanumerica && ehAlfanumerico(p.documento)) f.push(`CNPJ numérico (o layout do ${layout.nome} ainda não aceita CNPJ alfanumérico)`);
  return f;
}

/** O que falta no beneficiário (empresa e conta de cobrança); vazio = pode gerar. */
export function faltasBeneficiario(b: BeneficiarioCobranca): string[] {
  return faltasRemessa(b);
}

// ---------- layout de cada banco ----------

interface LayoutBanco {
  nome: string;
  /** v11.0: o banco recebe o CNPJ alfanumérico nas inscrições (headers, Q e T), no formato da G006 */
  inscricaoAlfanumerica: boolean;
  versaoArquivo: string;
  versaoLote: string;
  /** o que o banco exige além de CNPJ e agência */
  faltas(b: BeneficiarioCobranca): string[];
  headerArquivo(l: Linha, b: BeneficiarioCobranca): void;
  headerLote(l: Linha, b: BeneficiarioCobranca, r: RemessaCobrancaInput): void;
  p(l: Linha, b: BeneficiarioCobranca, t: TituloRemessa): void;
  q?(l: Linha, t: TituloRemessa): void;
  /** posições do retorno que mudam: nosso número e seu número no T, motivos, conta no header */
  retorno: { nossoNumero: [number, number]; seuNumero: [number, number]; motivos: [number, number]; agencia: [number, number]; conta?: [number, number]; codigo?: [number, number] };
}

/** Agência (5) + DV + conta (12) + DV + DV agência/conta: 20 posições do padrão FEBRABAN. */
function agenciaContaPadrao(b: BeneficiarioCobranca): string {
  const [ag, dvAg] = numeroEDigito(b.agencia, false);
  const [ct, dvCt] = numeroEDigito(b.conta, true);
  return num(ag, 5) + dvAg + num(ct, 12) + dvCt + " ";
}

/** Itaú: agência e conta sem DV, com o DAC (módulo 10 de agência + conta). */
function itauAgConta(b: BeneficiarioCobranca) {
  const ag = num(numeroEDigito(b.agencia, false)[0], 4);
  const ct = num(numeroEDigito(b.conta, true)[0], 5);
  return { ag, ct, dac: String(modulo10(ag + ct)) };
}

/** Caixa (layout 101): código do beneficiário de 6 dígitos à esquerda, com '0' na 7ª posição. */
const codigoCaixa = (b: BeneficiarioCobranca) => num(b.convenio, 6) + "0";

/** Banco do Brasil: convênio 9 + "0014" + carteira 2 + variação 3 + 2 brancos (20 posições). */
const blocoConvenioBB = (b: BeneficiarioCobranca) => num(b.convenio, 9) + "0014" + num(b.carteira, 2) + num(b.variacao, 3) + "  ";

const LAYOUTS: Record<string, LayoutBanco> = {
  "001": {
    nome: "Banco do Brasil",
    inscricaoAlfanumerica: true, // manual anterior ao CNPJ alfanumérico; o alfanumérico sai no formato da v11.0 (G006)
    versaoArquivo: "083",
    versaoLote: "042",
    faltas: (b) => [
      ...(digitos(b.convenio).length !== 7 ? ["Banco do Brasil: informe o convênio de 7 dígitos."] : []),
      ...(!digitos(b.carteira) ? ["Banco do Brasil: informe a carteira."] : []),
      ...(!digitos(b.variacao) ? ["Banco do Brasil: informe a variação da carteira."] : []),
    ],
    headerArquivo: (l, b) => l.put(33, 52, blocoConvenioBB(b)),
    headerLote: (l, b) => l.put(34, 53, blocoConvenioBB(b)),
    p: (l, b, t) => {
      const c17 = num(b.carteira, 2) === "17";
      l.put(38, 57, alfa(t.nossoNumero, 20))
        .put(58, 58, c17 ? "7" : "1")
        .put(59, 60, "11")
        .put(61, 62, c17 ? "22" : "11")
        .put(101, 106, "00000 ")
        .put(224, 227, "0000")
        .put(240, 240, "1");
    },
    retorno: { nossoNumero: [38, 57], seuNumero: [59, 73], motivos: [214, 223], agencia: [53, 57], conta: [59, 70] },
  },
  "033": {
    nome: "Santander",
    inscricaoAlfanumerica: true, // manual anterior ao CNPJ alfanumérico; o alfanumérico sai no formato da v11.0 (G006)
    versaoArquivo: "030",
    versaoLote: "030",
    faltas: (b) => (!b.convenio.trim() ? ["Santander: informe o código do convênio de cobrança."] : []),
    headerArquivo: (l, b) => l.put(33, 52, alfa(b.convenio, 20)),
    headerLote: (l, b) => l.put(34, 53, alfa(b.convenio, 20)),
    p: (l, _b, t) => {
      l.put(38, 57, alfa(num(t.nossoNumero, 12) + t.dvNossoNumero, 20))
        .put(58, 62, "1112 ");
    },
    retorno: { nossoNumero: [38, 57], seuNumero: [59, 73], motivos: [214, 223], agencia: [53, 57], conta: [59, 70] },
  },
  "104": {
    nome: "Caixa Econômica Federal",
    inscricaoAlfanumerica: true, // manual anterior ao CNPJ alfanumérico; o alfanumérico sai no formato da v11.0 (G006)
    versaoArquivo: "101",
    versaoLote: "060",
    faltas: (b) => (!digitos(b.convenio) || digitos(b.convenio).length > 6 ? ["Caixa: informe o código do beneficiário de 6 dígitos."] : []),
    headerArquivo: (l, b) => {
      const [ag, dvAg] = numeroEDigito(b.agencia, false);
      l.put(33, 52, "0".repeat(20)).put(53, 57, num(ag, 5)).put(58, 58, dvAg).put(59, 65, codigoCaixa(b)).put(66, 72, "0".repeat(7));
    },
    headerLote: (l, b) => {
      const [ag, dvAg] = numeroEDigito(b.agencia, false);
      l.put(12, 13, "00").put(34, 40, codigoCaixa(b)).put(41, 53, "0".repeat(13)).put(54, 58, num(ag, 5)).put(59, 59, dvAg).put(60, 65, num(b.convenio, 6)).put(66, 72, "0".repeat(7)).put(73, 73, "0");
    },
    p: (l, b, t) => {
      const [ag, dvAg] = numeroEDigito(b.agencia, false);
      l.put(18, 22, num(ag, 5))
        .put(23, 23, dvAg)
        .put(24, 30, codigoCaixa(b))
        .put(31, 39, "0".repeat(9))
        .put(40, 40, "0")
        .put(41, 57, num(t.nossoNumero, 17))
        .put(58, 62, "11220")
        .put(63, 73, alfa(t.seuNumero, 11))
        .put(74, 77, "    ")
        .put(101, 106, "000000")
        .put(221, 227, "3001060") // C026/C028/C029: não protestar; baixar/devolver em 60 dias (prazo não pode ser 000)
        .put(230, 239, "0".repeat(10));
    },
    retorno: { nossoNumero: [40, 56], seuNumero: [59, 69], motivos: [214, 223], agencia: [53, 57], codigo: [59, 64] },
  },
  "237": {
    nome: "Bradesco",
    inscricaoAlfanumerica: true, // manual anterior ao CNPJ alfanumérico; o alfanumérico sai no formato da v11.0 (G006)
    versaoArquivo: "084",
    versaoLote: "042",
    faltas: (b) => [...(!digitos(b.convenio) ? ["Bradesco: informe o código do convênio de cobrança."] : []), ...(!digitos(b.carteira) ? ["Bradesco: informe a carteira."] : [])],
    headerArquivo: (l, b) => l.put(33, 52, num(b.convenio, 20)),
    headerLote: (l, b) => l.put(34, 53, num(b.convenio, 20)),
    p: (l, b, t) => {
      l.put(38, 57, num(b.carteira, 3) + "00000" + num(t.nossoNumero, 11) + (t.dvNossoNumero || "0"))
        .put(58, 62, "11122");
    },
    retorno: { nossoNumero: [38, 57], seuNumero: [59, 73], motivos: [214, 223], agencia: [53, 57], conta: [59, 70] },
  },
  "341": {
    nome: "Itaú",
    inscricaoAlfanumerica: true, // manual anterior ao CNPJ alfanumérico; o alfanumérico sai no formato da v11.0 (G006)
    versaoArquivo: "040",
    versaoLote: "030",
    faltas: (b) => [...(!digitos(b.carteira) ? ["Itaú: informe a carteira."] : []), ...(!digitos(b.conta) ? ["Itaú: informe a conta."] : [])],
    headerArquivo: (l, b) => {
      const { ag, ct, dac } = itauAgConta(b);
      l.put(33, 52, " ".repeat(20)).put(53, 72, "0" + ag + " " + "0000000" + ct + " " + dac).put(167, 171, "00000").put(226, 228, "000");
    },
    headerLote: (l, b) => {
      const { ag, ct, dac } = itauAgConta(b);
      l.put(12, 13, "00").put(34, 53, " ".repeat(20)).put(54, 73, "0" + ag + " " + "0000000" + ct + " " + dac).put(104, 183, " ".repeat(80));
    },
    p: (l, b, t) => {
      const { ag, ct, dac } = itauAgConta(b);
      l.put(18, 37, "0" + ag + " " + "0000000" + ct + " " + dac)
        .put(38, 40, num(b.carteira, 3))
        .put(41, 48, num(t.nossoNumero, 8))
        .put(49, 49, t.dvNossoNumero || "0")
        .put(50, 57, " ".repeat(8))
        .put(58, 62, "00000")
        .put(63, 72, alfa(t.seuNumero, 10))
        .put(73, 77, "     ")
        .put(101, 106, "000000") // nota 10: agência cobradora e DAC zerados
        .put(107, 108, "08") // nota 11: 08 = duplicata de serviço (04 é mensalidade escolar no Itaú)
        .put(118, 118, "0")
        .put(142, 142, "0")
        .put(225, 226, "00")
        .put(227, 239, "0".repeat(13));
    },
    q: (l, t) => {
      l.put(34, 73, alfa(t.pagador.nome, 30) + " ".repeat(10)).put(170, 209, " ".repeat(40));
    },
    retorno: { nossoNumero: [41, 49], seuNumero: [59, 68], motivos: [214, 221], agencia: [54, 57], conta: [66, 70] },
  },
};

/** Bancos com layout de remessa e retorno de cobrança. */
export const BANCOS_REMESSA = Object.fromEntries(Object.entries(LAYOUTS).map(([k, v]) => [k, v.nome]));

/** O que falta no beneficiário para a remessa no layout do banco; vazio = pode gerar. */
export function faltasRemessa(b: BeneficiarioCobranca): string[] {
  const layout = LAYOUTS[digitos(b.banco)];
  if (!layout) return [`Remessa de cobrança do banco ${b.banco || "(sem código)"}: o layout deste banco não está no sistema. Bancos aceitos: ${Object.entries(BANCOS_REMESSA).map(([k, n]) => `${k} ${n}`).join(", ")}.`];
  const f: string[] = [];
  if (!documentoValido(b.cnpj)) f.push("Empresa: informe o CNPJ em Configurações › Empresa.");
  else if (ehAlfanumerico(b.cnpj) && !layout.inscricaoAlfanumerica) f.push(`Empresa com CNPJ alfanumérico: o layout do ${layout.nome} ainda pede CNPJ numérico.`);
  if (!digitos(b.agencia)) f.push("Conta de cobrança: informe a agência.");
  return [...f, ...layout.faltas(b)];
}

function headerArquivo(layout: LayoutBanco, b: BeneficiarioCobranca, r: RemessaCobrancaInput): string {
  const sp = partesSP(r.geradoEm);
  const l = new Linha()
    .put(1, 3, num(b.banco, 3))
    .put(4, 7, "0000")
    .put(8, 8, "0")
    .put(18, 18, tipoInscricaoCnab(b.cnpj))
    .put(19, 32, inscricaoCnab(b.cnpj, 14))
    .put(33, 52, alfa(b.convenio, 20))
    .put(53, 72, agenciaContaPadrao(b))
    .put(73, 102, alfa(b.nome, 30))
    .put(103, 132, alfa(layout.nome, 30))
    .put(143, 143, "1")
    .put(144, 151, sp.data)
    .put(152, 157, sp.hora)
    .put(158, 163, num(r.numero, 6))
    .put(164, 166, layout.versaoArquivo)
    .put(167, 171, "00000");
  layout.headerArquivo(l, b);
  return l.toString();
}

function headerLote(layout: LayoutBanco, b: BeneficiarioCobranca, r: RemessaCobrancaInput): string {
  const l = new Linha()
    .put(1, 3, num(b.banco, 3))
    .put(4, 7, "0001")
    .put(8, 8, "1")
    .put(9, 9, "R")
    .put(10, 11, "01")
    .put(14, 16, layout.versaoLote)
    .put(18, 18, tipoInscricaoCnab(b.cnpj))
    .put(19, 33, inscricaoCnab(b.cnpj, 15))
    .put(34, 53, alfa(b.convenio, 20))
    .put(54, 73, agenciaContaPadrao(b))
    .put(74, 103, alfa(b.nome, 30))
    .put(184, 191, num(r.numero, 8))
    .put(192, 199, partesSP(r.geradoEm).data)
    .put(200, 207, "00000000");
  layout.headerLote(l, b, r);
  return l.toString();
}

function segmentoP(layout: LayoutBanco, b: BeneficiarioCobranca, seq: number, t: TituloRemessa): string {
  const l = new Linha()
    .put(1, 3, num(b.banco, 3))
    .put(4, 7, "0001")
    .put(8, 8, "3")
    .put(9, 13, num(seq, 5))
    .put(14, 14, "P")
    .put(16, 17, MOVIMENTO[t.movimento])
    .put(18, 37, agenciaContaPadrao(b))
    .put(38, 57, alfa(t.nossoNumero + t.dvNossoNumero, 20))
    .put(58, 62, "11122") // simples, registrada, tradicional, o beneficiário emite e distribui
    .put(63, 77, alfa(t.seuNumero, 15))
    .put(78, 85, ddmmaaaa(t.vencimento))
    .put(86, 100, num(t.valor, 15))
    .put(101, 106, "00000 ")
    .put(107, 108, "04") // DS: duplicata de serviço
    .put(109, 109, "N")
    .put(110, 117, ddmmaaaa(t.emissao))
    .put(118, 118, "3") // juros: isento
    .put(119, 141, "0".repeat(23))
    .put(142, 142, "0") // sem desconto
    .put(143, 195, "0".repeat(53))
    .put(196, 220, alfa(t.seuNumero, 25))
    .put(221, 223, "300") // código e prazo de protesto: 3 = não protestar no FEBRABAN (no Santander H7817, C026: 3 = perfil do beneficiário)
    .put(224, 227, "2000") // não baixar/devolver
    .put(228, 229, "09") // real
    .put(230, 239, "0".repeat(10));
  layout.p(l, b, t);
  return l.toString();
}

function segmentoQ(layout: LayoutBanco, b: BeneficiarioCobranca, seq: number, t: TituloRemessa): string {
  const p = t.pagador;
  const cep = digitos(p.cep);
  const l = new Linha()
    .put(1, 3, num(b.banco, 3))
    .put(4, 7, "0001")
    .put(8, 8, "3")
    .put(9, 13, num(seq, 5))
    .put(14, 14, "Q")
    .put(16, 17, MOVIMENTO[t.movimento])
    .put(18, 18, tipoInscricaoCnab(p.documento))
    .put(19, 33, inscricaoCnab(p.documento, 15))
    .put(34, 73, alfa(p.nome, 40))
    .put(74, 113, alfa(p.endereco, 40))
    .put(114, 128, alfa(p.bairro, 15))
    .put(129, 133, num(cep.slice(0, 5), 5))
    .put(134, 136, num(cep.slice(5, 8), 3))
    .put(137, 151, alfa(p.cidade, 15))
    .put(152, 153, alfa(p.uf, 2))
    .put(154, 169, "0".repeat(16))
    .put(170, 209, alfa("", 40))
    .put(210, 212, "000");
  layout.q?.(l, t);
  return l.toString();
}

function trailerLote(b: BeneficiarioCobranca, registros: number, titulos: number, total: number): string {
  return new Linha()
    .put(1, 3, num(b.banco, 3))
    .put(4, 7, "0001")
    .put(8, 8, "5")
    .put(18, 23, num(registros, 6))
    .put(24, 29, num(titulos, 6))
    .put(30, 46, num(total, 17))
    .put(47, 115, "0".repeat(69))
    .toString();
}

function trailerArquivo(b: BeneficiarioCobranca, registros: number): string {
  return new Linha().put(1, 3, num(b.banco, 3)).put(4, 7, "9999").put(8, 8, "9").put(18, 23, num(1, 6)).put(24, 29, num(registros, 6)).put(30, 35, "000000").toString();
}

/** Arquivo de remessa de cobrança CNAB 240 no layout do banco: um lote com P e Q por título. */
export function remessaCobranca(r: RemessaCobrancaInput, b: BeneficiarioCobranca): string {
  const faltas = faltasRemessa(b);
  if (faltas.length) throw new Error(faltas.join(" "));
  if (!r.titulos.length) throw new Error("A remessa não tem boletos.");
  // C2: pedido de baixa só identifica o título; o pagador completo só é exigido na entrada.
  for (const t of r.titulos.filter((x) => x.movimento === "ENTRADA")) {
    const f = faltasPagadorNoBanco(t.pagador, b.banco);
    if (f.length) throw new Error(`Título ${t.seuNumero}: falta ${f.join(", ")}.`);
  }
  const layout = LAYOUTS[digitos(b.banco)];
  const linhas = [headerArquivo(layout, b, r), headerLote(layout, b, r)];
  let seq = 0;
  for (const t of r.titulos) {
    linhas.push(segmentoP(layout, b, ++seq, t));
    linhas.push(segmentoQ(layout, b, ++seq, t));
  }
  const total = r.titulos.reduce((s, t) => s + t.valor, 0);
  linhas.push(trailerLote(b, seq + 2, r.titulos.length, total));
  linhas.push(trailerArquivo(b, linhas.length + 1));
  for (const l of linhas) if (bytes(l) !== 240) throw new Error(`Linha da remessa de cobrança com ${bytes(l)} bytes (esperado 240).`);
  return linhas.join(FIM) + FIM;
}

/** Códigos de movimento do retorno (FEBRABAN 240, cobrança). */
export const OCORRENCIAS_RETORNO: Record<string, string> = {
  "02": "Entrada confirmada",
  "03": "Entrada rejeitada",
  "04": "Transferência de carteira/entrada",
  "05": "Transferência de carteira/baixa",
  "06": "Liquidação",
  "07": "Confirmação do recebimento da instrução de desconto",
  "08": "Confirmação do recebimento do cancelamento do desconto",
  "09": "Baixa",
  "11": "Títulos em carteira (em ser)",
  "12": "Confirmação do recebimento da instrução de abatimento",
  "13": "Confirmação do recebimento do cancelamento do abatimento",
  "14": "Confirmação do recebimento da alteração de vencimento",
  "17": "Liquidação após baixa ou liquidação de título não registrado",
  "19": "Confirmação do recebimento da instrução de protesto",
  "20": "Confirmação do recebimento da instrução de sustação/cancelamento de protesto",
  "23": "Remessa a cartório",
  "24": "Retirada de cartório e manutenção em carteira",
  "25": "Protestado e baixado",
  "26": "Instrução rejeitada",
  "27": "Confirmação do pedido de alteração de outros dados",
  "28": "Débito de tarifas/custas",
  "29": "Ocorrências do pagador",
  "30": "Alteração de dados rejeitada",
};

/** Motivos das ocorrências 03, 26 e 30 (tabela de rejeições da FEBRABAN, os mais comuns). */
export const MOTIVOS_REJEICAO: Record<string, string> = {
  "01": "Código do banco inválido",
  "02": "Código do registro detalhe inválido",
  "03": "Código do segmento inválido",
  "04": "Código de movimento não permitido para a carteira",
  "05": "Código de movimento inválido",
  "06": "Tipo/número de inscrição do beneficiário inválidos",
  "07": "Agência/conta/DV inválido",
  "08": "Nosso número inválido",
  "09": "Nosso número duplicado",
  "10": "Carteira inválida",
  "11": "Forma de cadastramento do título inválida",
  "12": "Tipo de documento inválido",
  "13": "Identificação da emissão do boleto inválida",
  "14": "Identificação da distribuição do boleto inválida",
  "15": "Características da cobrança incompatíveis",
  "16": "Data de vencimento inválida",
  "17": "Data de vencimento anterior à data de emissão",
  "18": "Vencimento fora do prazo de operação",
  "20": "Valor do título inválido",
  "21": "Espécie do título inválida",
  "22": "Espécie do título não permitida para a carteira",
  "23": "Aceite inválido",
  "24": "Data da emissão inválida",
  "25": "Data da emissão posterior à data de entrada",
  "26": "Código de juros de mora inválido",
  "27": "Valor/taxa de juros de mora inválido",
  "28": "Código do desconto inválido",
  "29": "Valor do desconto maior ou igual ao valor do título",
  "44": "Código da moeda inválido",
  "45": "Nome do pagador não informado",
  "46": "Tipo/número de inscrição do pagador inválidos",
  "47": "Endereço do pagador não informado",
  "48": "CEP inválido",
  "49": "CEP sem praça de cobrança",
  "52": "Unidade da federação inválida",
  "63": "Entrada para título já cadastrado",
};

/** Ocorrências que trazem motivo de rejeição no segmento T. */
const REJEICOES = new Set(["03", "26", "30"]);
/** Liquidações: sem o segmento U não há valor pago nem data do crédito. */
const LIQUIDACOES = new Set(["06", "17"]);

export interface OcorrenciaRetorno {
  /** número da linha do segmento T no arquivo (1 = primeira) */
  linha: number;
  /** número sequencial do registro T no lote (posições 9-13) */
  sequencia: number;
  codigo: string;
  descricao: string;
  nossoNumero: string;
  seuNumero: string;
  vencimento: Date | null;
  valor: number;
  tarifa: number;
  /** motivos já descritos ("45 Nome do pagador não informado") */
  motivos: string[];
  juros: number;
  desconto: number;
  abatimento: number;
  valorPago: number;
  valorLiquido: number;
  dataOcorrencia: Date | null;
  dataCredito: Date | null;
  /** CPF ou CNPJ do pagador no T (133-148); o CNPJ pode ser alfanumérico (v11.0) */
  inscricaoPagador: string;
}

export interface RetornoLido {
  banco: string;
  nsa: number;
  geradoEm: Date | null;
  /** agência e conta do header, só algarismos, sem zeros à esquerda */
  agencia: string;
  conta: string;
  /** código do beneficiário no header (Caixa) */
  codigoBeneficiario: string;
  ocorrencias: OcorrenciaRetorno[];
}

/** ddmmaaaa → data ao meio-dia UTC; zeros ou inválida → null. */
function data(s: string): Date | null {
  if (!/^\d{8}$/.test(s) || s === "00000000") return null;
  const d = new Date(Date.UTC(Number(s.slice(4)), Number(s.slice(2, 4)) - 1, Number(s.slice(0, 2)), 12));
  return d.getUTCDate() === Number(s.slice(0, 2)) ? d : null;
}
const valor = (s: string) => (/^\d+$/.test(s) ? Number(s) : 0);
/** Posição 1-based, inclusiva, como no manual. */
const campo = (l: string, de: number, ate: number) => l.slice(de - 1, ate);
const semZeros = (s: string) => digitos(s).replace(/^0+/, "");
const tipo = (l: string) => campo(l, 8, 8);

/** v11.0: CPF ou CNPJ (também alfanumérico) do pagador no T: tipo em 133, inscrição em 134-148. */
function inscricaoDoT(t: string): string {
  const d = docLimpo(campo(t, 134, 148));
  const tipoT = campo(t, 133, 133);
  return tipoT === "2" ? d.slice(-14) : tipoT === "1" ? d.slice(-11) : d.replace(/^0+/, "");
}

/** Spec 13 [S1]: bytes do arquivo de retorno em texto: tira o BOM UTF-8 e lê como latin1 (CNAB é ASCII). */
export function decodificarRetorno(b: Uint8Array): string {
  const inicio = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  return Buffer.from(b.subarray(inicio)).toString("latin1");
}

/**
 * Lê o arquivo de retorno de cobrança CNAB 240. Recusa o arquivo inteiro (B2), antes de qualquer
 * efeito, se não for um retorno de cobrança, se faltar trailer de lote ou de arquivo, se as contagens
 * de registros não fecharem ou se uma liquidação vier sem o segmento U.
 */
export function lerRetornoCobranca(texto: string): RetornoLido {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim().length);
  if (!linhas.length) throw new Error("O arquivo de retorno está vazio.");
  const ruins = linhas.map((l, i) => [i + 1, l.length] as const).filter(([, n]) => n !== 240);
  if (ruins.length) throw new Error(`Não é um arquivo CNAB 240: a linha ${ruins[0][0]} tem ${ruins[0][1]} posições (esperado 240).`);
  const header = linhas[0];
  if (tipo(header) !== "0") throw new Error("O arquivo não começa pelo header de arquivo (registro 0).");
  if (campo(header, 143, 143) !== "2") throw new Error("Este arquivo não é de retorno (código 2 na posição 143). Confira se não é a remessa.");
  const lote = linhas.find((l) => tipo(l) === "1");
  if (lote && (campo(lote, 9, 9) !== "T" || campo(lote, 10, 11) !== "01")) throw new Error("O lote não é de retorno de cobrança (operação T, serviço 01). Retorno de pagamentos é importado em Pagamentos em lote.");

  // B2: arquivo inteiro, com os trailers e as contagens.
  const incompleto = (m: string) => new Error(`Retorno incompleto, nada foi importado: ${m} Peça o arquivo de novo ao banco.`);
  const ultimo = linhas[linhas.length - 1];
  if (tipo(ultimo) !== "9") throw incompleto("falta o trailer de arquivo (registro 9) no fim.");
  if (valor(campo(ultimo, 24, 29)) !== linhas.length) throw incompleto(`o trailer de arquivo diz ${valor(campo(ultimo, 24, 29))} registros e o arquivo tem ${linhas.length}.`);
  let inicioLote = -1;
  for (let i = 1; i < linhas.length - 1; i++) {
    const t = tipo(linhas[i]);
    if (t === "1") {
      if (inicioLote >= 0) throw incompleto(`o lote que começa na linha ${inicioLote + 1} não tem trailer de lote (registro 5).`);
      inicioLote = i;
    } else if (t === "5") {
      if (inicioLote < 0) throw incompleto(`trailer de lote na linha ${i + 1} sem header de lote.`);
      const n = valor(campo(linhas[i], 18, 23));
      if (n !== i - inicioLote + 1) throw incompleto(`o trailer de lote da linha ${i + 1} diz ${n} registros e o lote tem ${i - inicioLote + 1}.`);
      inicioLote = -1;
    } else if (t !== "3") throw incompleto(`registro de tipo "${t}" na linha ${i + 1}.`);
  }
  if (inicioLote >= 0) throw incompleto(`falta o trailer de lote (registro 5) do lote que começa na linha ${inicioLote + 1}.`);

  const banco = campo(header, 1, 3);
  const pos = LAYOUTS[banco]?.retorno ?? { nossoNumero: [38, 57], seuNumero: [59, 73], motivos: [214, 223], agencia: [53, 57], conta: [59, 70] };
  const ocorrencias: OcorrenciaRetorno[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const t = linhas[i];
    if (tipo(t) !== "3" || campo(t, 14, 14) !== "T") continue;
    const u = linhas[i + 1] && tipo(linhas[i + 1]) === "3" && campo(linhas[i + 1], 14, 14) === "U" ? linhas[i + 1] : null;
    const codigo = campo(t, 16, 17);
    if (LIQUIDACOES.has(codigo) && !u) throw incompleto(`a liquidação da linha ${i + 1} veio sem o segmento U (valor pago e data do crédito).`);
    const brutos = campo(t, ...pos.motivos).match(/.{2}/g) ?? [];
    const motivos = brutos
      .map((m) => m.trim())
      .filter((m) => m && m !== "00")
      .map((m) => (REJEICOES.has(codigo) && MOTIVOS_REJEICAO[m] ? `${m} ${MOTIVOS_REJEICAO[m]}` : m));
    ocorrencias.push({
      linha: i + 1,
      sequencia: valor(campo(t, 9, 13)),
      codigo,
      descricao: OCORRENCIAS_RETORNO[codigo] ?? `Ocorrência ${codigo}`,
      nossoNumero: campo(t, ...pos.nossoNumero).trim(),
      seuNumero: campo(t, ...pos.seuNumero).trim(),
      vencimento: data(campo(t, 74, 81)),
      valor: valor(campo(t, 82, 96)),
      tarifa: valor(campo(t, 199, 213)),
      motivos,
      juros: u ? valor(campo(u, 18, 32)) : 0,
      desconto: u ? valor(campo(u, 33, 47)) : 0,
      abatimento: u ? valor(campo(u, 48, 62)) : 0,
      valorPago: u ? valor(campo(u, 78, 92)) : 0,
      valorLiquido: u ? valor(campo(u, 93, 107)) : 0,
      dataOcorrencia: u ? data(campo(u, 138, 145)) : null,
      dataCredito: u ? data(campo(u, 146, 153)) : null,
      inscricaoPagador: inscricaoDoT(t),
    });
  }
  return {
    banco,
    nsa: valor(campo(header, 158, 163)),
    geradoEm: data(campo(header, 144, 151)),
    agencia: semZeros(campo(header, ...pos.agencia)),
    conta: pos.conta ? semZeros(campo(header, ...pos.conta)) : "",
    codigoBeneficiario: pos.codigo ? semZeros(campo(header, ...pos.codigo)) : "",
    ocorrencias,
  };
}
