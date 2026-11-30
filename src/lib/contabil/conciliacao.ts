import { diffDays, parseDate } from "./datas";
import { parseBRL } from "./dinheiro";
import { LIMITES } from "@/lib/limites";

export interface StatementLineInput {
  date: Date;
  payee: string;
  reference: string;
  description?: string; // spec 05: onde o banco costuma pôr o txid do Pix
  amount: number; // + recebido, − pago
}

export interface MatchCandidate {
  kind: "DOCUMENT" | "TRANSACTION" | "BATCH"; // spec 07: BATCH = pagamento em lote inteiro
  id: string;
  date: Date;
  contactName: string;
  reference: string; // número do documento e referência
  amount: number; // valor com sinal: + entrada, − saída
}

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Semelhança simples por palavras em comum (0 a 1). */
export function nameSimilarity(a: string, b: string): number {
  const wa = new Set(norm(a).split(" ").filter((w) => w.length > 1));
  const wb = new Set(norm(b).split(" ").filter((w) => w.length > 1));
  if (!wa.size || !wb.size) return 0;
  let common = 0;
  wa.forEach((w) => wb.has(w) && common++);
  return common / Math.min(wa.size, wb.size);
}

/**
 * Pontua um candidato: valor igual vale mais; nome, referência e data próxima reforçam.
 * Sinal diferente (recebido x pago) nunca casa.
 */
export function matchScore(line: StatementLineInput, c: MatchCandidate): number {
  if (Math.sign(line.amount) !== Math.sign(c.amount) || line.amount === 0) return 0;
  let score = 0;
  if (line.amount === c.amount) score += 60;
  else {
    const ratio = Math.abs(line.amount - c.amount) / Math.abs(c.amount);
    if (ratio > 0.02) return 0;
    score += 30;
  }
  score += Math.round(nameSimilarity(line.payee, c.contactName) * 25);
  const ref = norm(line.reference + " " + line.payee);
  const digits = c.reference.replace(/\D/g, "").replace(/^0+/, "");
  if (digits && ref.replace(/\D/g, " ").split(" ").some((t) => t.replace(/^0+/, "") === digits)) score += 10;
  else if (c.reference && ref.includes(norm(c.reference))) score += 10;
  // spec 05 [V28]: o txid do Pix (número da fatura sem símbolos) no texto do extrato pesa mais.
  if (c.kind === "DOCUMENT") {
    const txid = c.reference.split(" ")[0].replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const texto = `${line.payee} ${line.reference} ${line.description ?? ""}`.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (txid.length >= 4 && texto.includes(txid)) score += 15;
  }
  const days = Math.abs(diffDays(line.date, c.date));
  score += days <= 3 ? 5 : days <= 15 ? 3 : days <= 45 ? 1 : 0;
  return score;
}

/** Sugestões ordenadas; só retorna candidatos com pontuação mínima. */
export function suggestMatches(line: StatementLineInput, candidates: MatchCandidate[], min = 60): (MatchCandidate & { score: number })[] {
  return candidates
    .map((c) => ({ ...c, score: matchScore(line, c) }))
    .filter((c) => c.score >= min)
    .sort((a, b) => b.score - a.score);
}

// ---------- Importação de extrato ----------

export interface ParsedStatementLine {
  date: Date;
  payee: string;
  description: string;
  reference: string;
  amount: number;
  fitId?: string;
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === sep && !q) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Spec 14 (F1): texto do extrato acima do limite vira erro com a linha e o campo. */
function conferirCampos(erros: string[], onde: string, campos: [campo: string, valor: string, limite: number][]) {
  for (const [campo, valor, limite] of campos) if (valor.length > limite) erros.push(`${onde}, ${campo}: no máximo ${limite} caracteres (o texto tem ${valor.length}).`);
}

/** Com qualquer erro, o arquivo inteiro fica de fora (até 10 erros na mensagem). */
function recusarSeErros(erros: string[]) {
  if (!erros.length) return;
  const resto = erros.length > 10 ? ` E mais ${erros.length - 10} erro(s).` : "";
  throw new Error(`${erros.slice(0, 10).join(" ")}${resto} Nada foi importado.`);
}

/**
 * CSV com cabeçalho. Colunas reconhecidas (sem acento/maiúsculas):
 * data, descricao/historico/favorecido, referencia/documento, valor
 * (ou credito + debito). Separador ; ou ,.
 */
export function parseCSV(text: string): ParsedStatementLine[] {
  const rows = text.replace(/^﻿/, "").split(/\r?\n/).filter((r) => r.trim());
  if (rows.length < 2) return [];
  const sep = (rows[0].match(/;/g)?.length ?? 0) >= (rows[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const header = splitCsvLine(rows[0], sep).map(norm);
  const find = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const iDate = find("data", "date");
  const iPayee = find("favorecido", "descricao", "historico", "payee", "description");
  const iDesc = find("descricao", "historico", "memo");
  const iRef = find("referencia", "documento", "doc", "reference");
  const iVal = find("valor", "amount");
  const iCred = find("credito", "entrada");
  const iDeb = find("debito", "saida");
  if (iDate < 0 || (iVal < 0 && iCred < 0 && iDeb < 0)) throw new Error("CSV sem colunas de data e valor.");
  const out: ParsedStatementLine[] = [];
  const erros: string[] = [];
  for (const [k, row] of rows.slice(1).entries()) {
    const cols = splitCsvLine(row, sep);
    const date = parseDate(cols[iDate]);
    if (!date) continue;
    let amount: number | null;
    if (iVal >= 0) amount = parseBRL(cols[iVal]);
    else amount = (parseBRL(cols[iCred] ?? "") ?? 0) - Math.abs(parseBRL(cols[iDeb] ?? "") ?? 0);
    if (amount === null || amount === 0) continue;
    const payee = iPayee >= 0 ? cols[iPayee] : "";
    const description = iDesc >= 0 && iDesc !== iPayee ? cols[iDesc] : "";
    const reference = iRef >= 0 ? cols[iRef] : "";
    conferirCampos(erros, `Linha ${k + 2}`, [["favorecido", payee, LIMITES.descricao], ["memo", description, LIMITES.descricao], ["referência", reference, LIMITES.referencia]]);
    out.push({ date, payee: payee || "Sem descrição", description, reference, amount });
  }
  recusarSeErros(erros);
  return out;
}

/** OFX 1.x (SGML) ou 2.x (XML): lê STMTTRN. */
export function parseOFX(text: string): ParsedStatementLine[] {
  const out: ParsedStatementLine[] = [];
  const erros: string[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (b: string, name: string) => {
    const m = new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(b);
    return m ? m[1].trim() : "";
  };
  for (const [k, b] of blocks.entries()) {
    const body = b.split(/<\/STMTTRN>/i)[0];
    const date = parseDate(tag(body, "DTPOSTED"));
    const raw = tag(body, "TRNAMT");
    const amount = raw ? Math.round(parseFloat(raw.replace(",", ".")) * 100) : NaN;
    if (!date || !Number.isFinite(amount) || amount === 0) continue;
    const name = tag(body, "NAME");
    const memo = tag(body, "MEMO");
    const reference = tag(body, "CHECKNUM") || tag(body, "REFNUM");
    const fitId = tag(body, "FITID");
    conferirCampos(erros, `Transação ${k + 1}`, [["favorecido", name, LIMITES.descricao], ["memo", memo, LIMITES.descricao], ["referência", reference, LIMITES.referencia], ["FITID", fitId, LIMITES.fitId]]);
    out.push({ date, payee: name || memo || "Sem descrição", description: name ? memo : "", reference, amount, fitId: fitId || undefined });
  }
  recusarSeErros(erros);
  return out;
}

export interface LinhaExistente {
  date: Date;
  amount: number;
  payee: string;
  fitId: string | null;
}

/**
 * Separa as linhas do arquivo que ainda não estão no banco. Cada existente casa no máximo uma vez,
 * então linhas iguais dentro do próprio arquivo contam por ocorrência e nunca se anulam entre si.
 */
export function separarNovas(parsed: ParsedStatementLine[], existentes: LinhaExistente[]): { novas: ParsedStatementLine[]; repetidas: number } {
  const usadas = new Set<number>();
  const novas: ParsedStatementLine[] = [];
  const casa = (p: ParsedStatementLine, e: LinhaExistente) => e.date.getTime() === p.date.getTime() && e.amount === p.amount && e.payee === p.payee;
  for (const p of parsed) {
    let achada = p.fitId ? existentes.findIndex((e, i) => !usadas.has(i) && e.fitId === p.fitId) : -1;
    if (achada < 0) achada = existentes.findIndex((e, i) => !usadas.has(i) && casa(p, e) && (!p.fitId || e.fitId === null));
    if (achada < 0) novas.push(p);
    else usadas.add(achada);
  }
  return { novas, repetidas: usadas.size };
}

export function parseStatement(fileName: string, text: string): ParsedStatementLine[] {
  if (/\.ofx$/i.test(fileName) || /<OFX>/i.test(text)) return parseOFX(text);
  return parseCSV(text);
}
