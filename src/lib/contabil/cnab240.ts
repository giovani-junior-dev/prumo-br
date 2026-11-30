// Remessa de pagamentos [X06]: arquivo CNAB 240 no "Layout Padrão FEBRABAN 240 posições", versão 11.0
// (11/09/2026; header de arquivo versão 103; um lote de pagamento a fornecedores, versão 046, por forma —
// crédito em conta no mesmo banco 01, TED 03 ou Pix 45 —; segmentos A e B por pagamento; trailers) e CSV de Pix em lote. Spec 13: retorno do
// banco. A 11.0 manteve as posições da 10.11 e passou o número de inscrição (G006) a alfanumérico.
// Campos numéricos com zeros à esquerda; texto em maiúsculas, sem acento, completado com espaços.
import { formatDate } from "./datas";
import { campoCsv } from "./csv";
import { OCORRENCIAS_DE_AGENDAMENTO, OCORRENCIAS_DE_PAGAMENTO, OCORRENCIAS_G059, ehInformativa } from "./febraban-g059";

export interface Endereco {
  logradouro: string;
  numero: string;
  complemento: string;
  cidade: string;
  cep: string;
  uf: string;
}

export interface EmpresaRemessa {
  nome: string;
  cnpj: string;
  bancoCodigo: string;
  agencia: string;
  conta: string;
  convenio: string;
  codigoEmpresa: string;
  endereco?: Endereco;
  /** nome do banco no header de arquivo (spec 13) */
  bancoNome?: string;
}

export interface FavorecidoRemessa {
  nome: string;
  documento: string;
  bancoCodigo: string;
  agencia: string;
  conta: string;
  tipoConta: string;
  pixTipo: string;
  pixChave: string;
  endereco?: Endereco;
}

export interface PagamentoRemessa {
  fornecedorId: string;
  /** centavos */
  valor: number;
  data: Date;
  /** número da conta a pagar (seu número) */
  seuNumero: string;
}

export interface LoteRemessa {
  /** número sequencial do arquivo (NSA) */
  numero: number;
  geradoEm: Date;
  pagamentos: PagamentoRemessa[];
}

export type FormaPagamento = "PIX" | "TED";
/** Forma do lote no arquivo: dados bancários no mesmo banco da empresa viram crédito em conta (R11). */
type FormaDoLote = FormaPagamento | "CREDITO_EM_CONTA";

const FIM = "\r\n";
/** G029 (forma de lançamento) e P001 (câmara): crédito em conta 01/000, TED 03/018, Pix 45/009. */
const FORMA: Record<FormaDoLote, { codigo: string; camara: string }> = {
  CREDITO_EM_CONTA: { codigo: "01", camara: "000" },
  TED: { codigo: "03", camara: "018" },
  PIX: { codigo: "45", camara: "009" },
};
/** G019 e G030 da versão 10.11: layout do arquivo e do lote de pagamentos. */
const VERSAO_ARQUIVO = "103";
const VERSAO_LOTE = "046";
/** P011: código de finalidade da TED do Banco Central, 00005 = pagamento de fornecedores. */
const FINALIDADE_TED_FORNECEDORES = "00005";
/** G100: forma de iniciação do Pix (05 = dados bancários não é usada: Pix só com chave). */
const INICIACAO_PIX: Record<string, string> = { TELEFONE: "01", EMAIL: "02", CPF: "03", CNPJ: "03", ALEATORIA: "04" };

const digitos = (s: string) => (s ?? "").replace(/\D/g, "");
const ASCII = /^[ -~]*$/;
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Texto: sem acento, maiúsculas, só caracteres seguros, cortado e completado com espaços. */
export function alfa(s: string, n: number): string {
  const limpo = (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 &.,\-/()@]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.slice(0, n).padEnd(n, " ");
}

/** Número: só dígitos, zeros à esquerda. Erro se não cabe. */
export function num(v: string | number, n: number): string {
  const d = typeof v === "number" ? String(Math.round(v)) : digitos(v);
  if (d.length > n) throw new Error(`Valor "${v}" não cabe em ${n} posições do arquivo de remessa.`);
  return d.padStart(n, "0");
}

const brancos = (n: number) => " ".repeat(n);
/** Datas de calendário (vencimento, data do pagamento) gravadas ao meio-dia UTC. */
const ddmmaaaa = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCMonth() + 1).padStart(2, "0")}${d.getUTCFullYear()}`;

const SP = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** Data (ddmmaaaa) e hora (hhmmss) de geração no fuso de São Paulo: o arquivo gerado às 22h de Brasília leva a data de Brasília. */
export function partesSP(d: Date) {
  const p = Object.fromEntries(SP.formatToParts(d).map((x) => [x.type, x.value]));
  return { data: `${p.day}${p.month}${p.year}`, hora: `${p.hour}${p.minute}${p.second}` };
}

/** Agência ou conta "1234-5" → número e dígito. Sem hífen, o último dígito é o verificador só para conta. */
function numeroEDigito(s: string, comDigito: boolean): [string, string] {
  const t = (s ?? "").trim();
  const m = /^(.*?)[-\s]([0-9xX])$/.exec(t);
  if (m) return [digitos(m[1]), m[2].toUpperCase()];
  const d = digitos(t);
  return comDigito && d.length > 1 ? [d.slice(0, -1), d.slice(-1)] : [d, " "];
}

function agenciaConta(agencia: string, conta: string): string {
  const [ag, dvAg] = numeroEDigito(agencia, false);
  const [ct, dvCt] = numeroEDigito(conta, true);
  return num(ag, 5) + (dvAg === " " ? " " : dvAg) + num(ct, 12) + dvCt + " ";
}

/** CPF (11 dígitos) ou CNPJ, inclusive o alfanumérico da v11.0: letras maiúsculas e dígitos, sem pontuação. */
const documento = (doc: string) => (doc ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const ehCpf = (doc: string) => /^\d{11}$/.test(documento(doc));
const ehCnpj = (doc: string) => /^[0-9A-Z]{12}\d{2}$/.test(documento(doc));
const tipoInscricao = (doc: string) => (ehCnpj(doc) ? "2" : "1");
/** G006 na v11.0: CNPJ alfanumérico como está (14 posições); CPF numérico com zeros à esquerda. */
const inscricao = (doc: string) => (ehCnpj(doc) ? documento(doc) : num(digitos(doc), 14));

/** Pix quando o fornecedor tem chave; TED com banco, agência e conta; null sem os dois. */
export function formaDoPagamento(f: FavorecidoRemessa): FormaPagamento | null {
  if (f.pixChave?.trim() && INICIACAO_PIX[f.pixTipo]) return "PIX";
  if (digitos(f.bancoCodigo).length === 3 && digitos(f.agencia) && digitos(f.conta)) return "TED";
  return null;
}

/** R11: favorecido com conta no mesmo banco da empresa recebe crédito em conta corrente, não TED. */
function formaDoLote(f: FavorecidoRemessa, bancoEmpresa: string): FormaDoLote | null {
  const forma = formaDoPagamento(f);
  return forma === "TED" && digitos(f.bancoCodigo) === bancoEmpresa ? "CREDITO_EM_CONTA" : forma;
}

const ROTULO_DA_FORMA: Record<FormaDoLote, string> = { CREDITO_EM_CONTA: "Crédito em conta", TED: "TED", PIX: "Pix" };

/** Rótulo da forma do pagamento na tela do lote, a mesma do arquivo (F5); null sem chave Pix nem dados bancários. */
export function rotuloDaForma(f: FavorecidoRemessa, bancoEmpresa: string): string | null {
  const forma = formaDoLote(f, digitos(bancoEmpresa));
  return forma && ROTULO_DA_FORMA[forma];
}

/** Seu número como vai no segmento A (e volta no retorno): sem acento, maiúsculas, até 20 posições. */
export const seuNumeroDaRemessa = (numero: string) => alfa(numero, 20).trim();

/** O que falta para gerar a remessa (empresa e fornecedores); vazio = pode gerar. */
export function faltasRemessa(empresa: EmpresaRemessa, pagamentos: PagamentoRemessa[], fornecedores: Record<string, FavorecidoRemessa>): string[] {
  const faltas: string[] = [];
  if (digitos(empresa.bancoCodigo).length !== 3 || !empresa.convenio.trim()) faltas.push("Conta bancária da empresa: informe o código do banco e o convênio da remessa.");
  if (!ehCpf(empresa.cnpj) && !ehCnpj(empresa.cnpj)) faltas.push("Empresa: informe o CNPJ em Configurações › Empresa.");
  if (!digitos(empresa.agencia) || !digitos(empresa.conta)) faltas.push("Conta bancária da empresa: informe agência e conta.");
  // B3: o retorno acha o pagamento pelo seu número como foi no arquivo; dois iguais não se distinguem
  const numeros = new Map<string, string>();
  for (const p of pagamentos) {
    const n = seuNumeroDaRemessa(p.seuNumero);
    const outro = numeros.get(n);
    if (outro !== undefined && outro !== p.seuNumero) faltas.push(`As contas ${outro} e ${p.seuNumero} ficam com o mesmo número na remessa (${n}): mude o número de uma delas.`);
    else numeros.set(n, p.seuNumero);
  }
  const vistos = new Set<string>();
  for (const p of pagamentos) {
    if (vistos.has(p.fornecedorId)) continue;
    vistos.add(p.fornecedorId);
    const f = fornecedores[p.fornecedorId];
    if (!f) faltas.push(`Fornecedor ${p.fornecedorId} não encontrado.`);
    else if (!formaDoPagamento(f)) faltas.push(`${f.nome}: sem chave Pix e sem banco, agência e conta.`);
    else {
      if (!ehCpf(f.documento) && !ehCnpj(f.documento)) faltas.push(`${f.nome}: informe o CPF ou CNPJ do favorecido.`);
      // A chave vai como está no segmento B: fora do ASCII imprimível, a linha passaria de 240 bytes.
      if (formaDoPagamento(f) === "PIX" && !ASCII.test(f.pixChave.trim())) faltas.push(`${f.nome}: a chave Pix tem caracteres fora do padrão do arquivo (acentos ou símbolos).`);
    }
  }
  return faltas;
}

function headerArquivo(e: EmpresaRemessa, lote: LoteRemessa): string {
  const sp = partesSP(lote.geradoEm);
  return (
    num(e.bancoCodigo, 3) +
    "0000" +
    "0" +
    brancos(9) +
    tipoInscricao(e.cnpj) +
    inscricao(e.cnpj) +
    alfa(e.convenio, 20) +
    agenciaConta(e.agencia, e.conta) +
    alfa(e.nome, 30) +
    alfa(e.bancoNome ?? "", 30) +
    brancos(10) +
    "1" +
    sp.data +
    sp.hora +
    num(lote.numero, 6) +
    VERSAO_ARQUIVO +
    "01600" +
    brancos(20) +
    alfa(e.codigoEmpresa, 20) +
    brancos(29)
  );
}

function headerLote(e: EmpresaRemessa, n: number, forma: FormaDoLote): string {
  const end = e.endereco;
  return (
    num(e.bancoCodigo, 3) +
    num(n, 4) +
    "1" +
    "C" +
    "20" +
    FORMA[forma].codigo +
    VERSAO_LOTE +
    " " +
    tipoInscricao(e.cnpj) +
    inscricao(e.cnpj) +
    alfa(e.convenio, 20) +
    agenciaConta(e.agencia, e.conta) +
    alfa(e.nome, 30) +
    alfa("", 40) +
    alfa(end?.logradouro ?? "", 30) +
    num(digitos(end?.numero ?? "").slice(0, 5), 5) +
    alfa(end?.complemento ?? "", 15) +
    alfa(end?.cidade ?? "", 20) +
    num(digitos(end?.cep ?? "").slice(0, 5), 5) +
    num(digitos(end?.cep ?? "").slice(5, 8), 3) +
    alfa(end?.uf ?? "", 2) +
    "01" +
    brancos(6) +
    brancos(10)
  );
}

function segmentoA(bancoEmpresa: string, n: number, seq: number, p: PagamentoRemessa, f: FavorecidoRemessa, forma: FormaDoLote): string {
  const pix = forma === "PIX";
  return (
    num(bancoEmpresa, 3) +
    num(n, 4) +
    "3" +
    num(seq, 5) +
    "A" +
    "0" +
    "00" +
    FORMA[forma].camara +
    (pix && !digitos(f.bancoCodigo) ? "000" : num(f.bancoCodigo, 3)) +
    (pix && !digitos(f.conta) ? num(0, 5) + " " + num(0, 12) + "  " : agenciaConta(f.agencia, f.conta)) +
    alfa(f.nome, 30) +
    alfa(p.seuNumero, 20) +
    ddmmaaaa(p.data) +
    "BRL" +
    num(0, 15) +
    num(p.valor, 15) +
    brancos(20) +
    num(0, 8) +
    num(0, 15) +
    alfa("", 40) +
    brancos(2) +
    (forma === "TED" ? FINALIDADE_TED_FORNECEDORES : brancos(5)) +
    brancos(2) +
    brancos(3) +
    "0" +
    brancos(10)
  );
}

function segmentoB(bancoEmpresa: string, n: number, seq: number, f: FavorecidoRemessa, forma: FormaDoLote): string {
  const inicio = num(bancoEmpresa, 3) + num(n, 4) + "3" + num(seq, 5) + "B";
  if (forma === "PIX") {
    // G101: chave CPF/CNPJ (03) vai na inscrição do favorecido; telefone, e-mail e aleatória na informação 12.
    const porDocumento = INICIACAO_PIX[f.pixTipo] === "03";
    const doFavorecido = porDocumento ? f.pixChave : f.documento;
    const chave = porDocumento ? "" : f.pixChave.trim().slice(0, 99);
    return inicio + alfa(INICIACAO_PIX[f.pixTipo], 3) + tipoInscricao(doFavorecido) + inscricao(doFavorecido) + brancos(35) + brancos(60) + chave.padEnd(99, " ") + brancos(6) + num(0, 8);
  }
  const end = f.endereco;
  return (
    inicio +
    brancos(3) +
    tipoInscricao(f.documento) +
    inscricao(f.documento) +
    // G101, informações 10 e 11: logradouro (35), número, complemento, bairro, cidade (15), CEP e UF
    alfa(end?.logradouro ?? "", 35) +
    num(digitos(end?.numero ?? "").slice(0, 5), 5) +
    alfa(end?.complemento ?? "", 15) +
    alfa("", 15) +
    alfa(end?.cidade ?? "", 15) +
    num(digitos(end?.cep ?? "").slice(0, 5), 5) +
    num(digitos(end?.cep ?? "").slice(5, 8), 3) +
    alfa(end?.uf ?? "", 2) +
    // informação 12: vencimento, valores do documento, código do favorecido e aviso
    num(0, 8) +
    num(0, 15) +
    num(0, 15) +
    num(0, 15) +
    num(0, 15) +
    num(0, 15) +
    alfa("", 15) +
    "0" +
    // UG centralizadora (SIAPE) e ISPB
    brancos(6) +
    num(0, 8)
  );
}

function trailerLote(banco: string, n: number, registros: number, soma: number): string {
  return num(banco, 3) + num(n, 4) + "5" + brancos(9) + num(registros, 6) + num(soma, 18) + num(0, 18) + num(0, 6) + brancos(165) + brancos(10);
}

function trailerArquivo(banco: string, lotes: number, registros: number): string {
  return num(banco, 3) + "9999" + "9" + brancos(9) + num(lotes, 6) + num(registros, 6) + num(0, 6) + brancos(205);
}

/** Arquivo CNAB 240 de pagamentos. Erro com a lista do que falta (dados da empresa ou do fornecedor). */
export function cnab240(lote: LoteRemessa, empresa: EmpresaRemessa, fornecedores: Record<string, FavorecidoRemessa>): string {
  const faltas = faltasRemessa(empresa, lote.pagamentos, fornecedores);
  if (faltas.length) throw new Error(faltas.join(" "));
  if (!lote.pagamentos.length) throw new Error("O lote não tem pagamentos.");
  const banco = digitos(empresa.bancoCodigo);
  const linhas = [headerArquivo(empresa, lote)];
  let n = 0;
  for (const forma of ["CREDITO_EM_CONTA", "TED", "PIX"] as FormaDoLote[]) {
    const doLote = lote.pagamentos.filter((p) => formaDoLote(fornecedores[p.fornecedorId], banco) === forma);
    if (!doLote.length) continue;
    n++;
    const inicio = linhas.length;
    linhas.push(headerLote(empresa, n, forma));
    let seq = 0;
    for (const p of doLote) {
      const f = fornecedores[p.fornecedorId];
      linhas.push(segmentoA(banco, n, ++seq, p, f, forma));
      linhas.push(segmentoB(banco, n, ++seq, f, forma));
    }
    linhas.push(trailerLote(banco, n, linhas.length - inicio + 1, doLote.reduce((s, p) => s + p.valor, 0)));
  }
  linhas.push(trailerArquivo(banco, n, linhas.length + 1));
  for (const l of linhas) if (bytes(l) !== 240) throw new Error(`Linha da remessa com ${bytes(l)} bytes (esperado 240).`);
  return linhas.join(FIM) + FIM;
}

const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** CSV de Pix em lote: uma linha por pagamento. Erro quando algum fornecedor não tem chave Pix. */
export function csvPixLote(lote: LoteRemessa, fornecedores: Record<string, FavorecidoRemessa>): string {
  const sem = [...new Set(lote.pagamentos.map((p) => p.fornecedorId))].map((id) => fornecedores[id]).filter((f) => !f || !f.pixChave?.trim() || !INICIACAO_PIX[f.pixTipo]);
  if (sem.length) throw new Error(sem.map((f) => `${f?.nome ?? "Fornecedor"}: sem chave Pix.`).join(" "));
  const linhas = ["tipo_chave;chave;nome;documento;valor;data;identificacao"];
  for (const p of lote.pagamentos) {
    const f = fornecedores[p.fornecedorId];
    // Telefone vai como +55 e dígitos (o "+" da chave não é fórmula); o resto passa por campoCsv.
    const chave = f.pixTipo === "TELEFONE" ? `+${digitos(f.pixChave)}` : campoCsv(f.pixChave.trim());
    linhas.push([campoCsv(f.pixTipo), chave, campoCsv(f.nome), digitos(f.documento), reais(p.valor), formatDate(p.data), campoCsv(p.seuNumero)].join(";"));
  }
  return linhas.join(FIM) + FIM;
}

// ---------- Retorno de pagamentos (spec 13, Z3) ----------

export type SituacaoRetorno = "CONFIRMADO" | "REJEITADO" | "PENDENTE";

export interface PagamentoRetorno {
  lote: number;
  seuNumero: string;
  /** centavos, como veio na remessa */
  valor: number;
  nossoNumero: string;
  dataReal: Date | null;
  valorReal: number;
  ocorrencias: string[];
  situacao: SituacaoRetorno;
  motivo: string;
}

export interface RetornoPagamentos {
  banco: string;
  inscricao: string;
  geradoEm: Date | null;
  nsa: number;
  pagamentos: PagamentoRetorno[];
}

const descricao = (c: string) => `${c} — ${OCORRENCIAS_G059[c] ?? "ocorrência fora da tabela FEBRABAN; confira com o banco"}`;
const ehErro = (c: string) => !!OCORRENCIAS_G059[c] && !OCORRENCIAS_DE_PAGAMENTO.has(c) && !OCORRENCIAS_DE_AGENDAMENTO.has(c) && !ehInformativa(c);

/**
 * Situação do pagamento pelas ocorrências do banco (G059): 00 ou 03 confirmam; um código de erro rejeita
 * (o motivo junta as descrições); só agendamento (BD, BE), informativa (Z*) ou código desconhecido fica
 * pendente, sem efeito no razão.
 */
export function situacaoDasOcorrencias(codigos: string[]): { situacao: SituacaoRetorno; motivo: string } {
  if (!codigos.length) return { situacao: "PENDENTE", motivo: "Sem ocorrência do banco." };
  if (codigos.some((c) => OCORRENCIAS_DE_PAGAMENTO.has(c))) {
    return { situacao: "CONFIRMADO", motivo: codigos.filter((c) => !OCORRENCIAS_DE_PAGAMENTO.has(c)).map(descricao).join("; ") };
  }
  const erros = codigos.filter(ehErro);
  if (erros.length) return { situacao: "REJEITADO", motivo: erros.map(descricao).join("; ") };
  return { situacao: "PENDENTE", motivo: codigos.map(descricao).join("; ") };
}

/** Posições 231 a 240: até 5 códigos de 2 caracteres. */
const ocorrenciasDo = (linha: string) => (linha.slice(230, 240).match(/.{2}/g) ?? []).map((c) => c.trim()).filter((c) => c.length === 2);

/** dd mm aaaa → data (meio-dia UTC); zeros ou data impossível → null. */
function dataDoArquivo(s: string): Date | null {
  if (!/^\d{8}$/.test(s) || s === "00000000") return null;
  const [d, m, a] = [Number(s.slice(0, 2)), Number(s.slice(2, 4)), Number(s.slice(4, 8))];
  const data = new Date(Date.UTC(a, m - 1, d, 12));
  return data.getUTCDate() === d && data.getUTCMonth() === m - 1 ? data : null;
}

const incompleto = (motivo: string) => new Error(`Arquivo de retorno incompleto: ${motivo}. Peça ao banco o arquivo inteiro.`);

/**
 * Lê o arquivo de retorno CNAB 240 de pagamentos (código 2 no header de arquivo). Confere 240 posições
 * por linha, os trailers de lote e de arquivo, e devolve cada segmento A com a situação. Ocorrência de erro
 * no header de lote (ex.: HA, lote não aceito) rejeita os pagamentos daquele lote.
 */
export function lerRetornoPagamentos(texto: string): RetornoPagamentos {
  // S2: fim de arquivo do DOS (^Z) e linhas finais só com espaços não são registros
  const linhas = texto.replace(/\x1A+$/, "").split(/\r?\n/);
  while (linhas.length && /^[\s\x1A]*$/.test(linhas[linhas.length - 1])) linhas.pop();
  for (let i = linhas.length - 1; i >= 0; i--) if (!linhas[i].length) linhas.splice(i, 1);
  if (!linhas.length) throw new Error("O arquivo de retorno está vazio.");
  linhas.forEach((l, i) => {
    if (l.length !== 240) throw new Error(`A linha ${i + 1} tem ${l.length} posições; o CNAB 240 tem 240 em cada linha.`);
  });
  const header = linhas[0];
  if (header[7] !== "0") throw new Error("O arquivo não começa com o header de arquivo do CNAB 240.");
  if (header[142] !== "2") throw new Error("O arquivo não é um retorno do banco (o código no header é de remessa). Escolha o arquivo de retorno.");
  const trailer = linhas[linhas.length - 1];
  if (trailer[7] !== "9") throw incompleto("falta o trailer de arquivo");
  if (Number(trailer.slice(23, 29)) !== linhas.length) throw incompleto(`o trailer conta ${Number(trailer.slice(23, 29))} registros e o arquivo tem ${linhas.length}`);

  const pagamentos: PagamentoRetorno[] = [];
  let lote: { numero: number; inicio: number; erros: string[] } | null = null;
  let lotes = 0;
  for (let i = 1; i < linhas.length - 1; i++) {
    const l = linhas[i];
    const tipo = l[7];
    if (tipo === "1") {
      if (lote) throw incompleto(`o lote ${lote.numero} não tem trailer`);
      lote = { numero: Number(l.slice(3, 7)), inicio: i, erros: ocorrenciasDo(l).filter(ehErro) };
      lotes++;
    } else if (tipo === "5") {
      if (!lote) throw incompleto(`trailer de lote sem header na linha ${i + 1}`);
      const registros = i - lote.inicio + 1;
      if (Number(l.slice(17, 23)) !== registros) throw incompleto(`o trailer do lote ${lote.numero} conta ${Number(l.slice(17, 23))} registros e o lote tem ${registros}`);
      lote = null;
    } else if (tipo === "3") {
      if (!lote) throw incompleto(`detalhe fora de lote na linha ${i + 1}`);
      if (l[13] !== "A") continue;
      const proprias = ocorrenciasDo(l);
      const codigos = lote.erros.length ? [...lote.erros, ...proprias.filter((c) => !OCORRENCIAS_DE_PAGAMENTO.has(c))] : proprias;
      const { situacao, motivo } = situacaoDasOcorrencias(codigos);
      pagamentos.push({
        lote: lote.numero,
        seuNumero: l.slice(73, 93).trim(),
        valor: Number(l.slice(119, 134)),
        nossoNumero: l.slice(134, 154).trim(),
        dataReal: dataDoArquivo(l.slice(154, 162)),
        valorReal: Number(l.slice(162, 177)) || 0,
        ocorrencias: proprias,
        situacao,
        motivo,
      });
    } else {
      throw new Error(`Registro de tipo "${tipo}" inesperado na linha ${i + 1}.`);
    }
  }
  if (lote) throw incompleto(`o lote ${lote.numero} não tem trailer`);
  if (Number(trailer.slice(17, 23)) !== lotes) throw incompleto(`o trailer conta ${Number(trailer.slice(17, 23))} lotes e o arquivo tem ${lotes}`);
  return { banco: header.slice(0, 3), inscricao: header.slice(18, 32), geradoEm: dataDoArquivo(header.slice(143, 151)), nsa: Number(header.slice(157, 163)), pagamentos };
}
