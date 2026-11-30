// Importador CSV genérico. Funções puras: ler o texto (separador ; ou , detectado, aspas, BOM),
// mapear colunas por nome ou apelido, converter tipos brasileiros e validar linha a linha.
// Quem grava é a action de cada tela, numa transação só, depois de Confirmar.
import { LIMITES } from "@/lib/limites";

export type TipoCampo = "texto" | "numero" | "dinheiro" | "data" | "booleano";

export interface CampoCsv {
  chave: string;
  apelidos?: string[];
  obrigatorio?: boolean;
  tipo?: TipoCampo;
  /** Spec 14 (R41): tamanho máximo do texto; sem ele, vale o limite de observação. */
  limite?: number;
}

export interface ErroCsv {
  /** Número do registro no arquivo, contando o cabeçalho como linha 1. */
  linha: number;
  campo: string;
  mensagem: string;
}

export type ResultadoValidar = null | undefined | string | { campo: string; mensagem: string } | { campo: string; mensagem: string }[];

export interface OpcoesImportar<T> {
  campos: CampoCsv[];
  /** Regra extra por linha; recebe também as linhas válidas anteriores (para achar repetidos). */
  validar?: (obj: T, linha: number, anteriores: T[]) => ResultadoValidar;
}

function detectarSeparador(texto: string): ";" | "," {
  let pv = 0;
  let v = 0;
  let aspas = false;
  for (const c of texto) {
    if (c === '"') aspas = !aspas;
    else if (!aspas && (c === "\n" || c === "\r")) break;
    else if (!aspas && c === ";") pv++;
    else if (!aspas && c === ",") v++;
  }
  return v > pv ? "," : ";";
}

/** Linhas e células do CSV, sem linhas vazias. */
export function lerCsv(texto: string): string[][] {
  const t = texto.replace(/^﻿/, "");
  const sep = detectarSeparador(t);
  const linhas: string[][] = [];
  let linha: string[] = [];
  let cel = "";
  let aspas = false;
  const fecharCelula = () => {
    linha.push(cel.trim());
    cel = "";
  };
  const fecharLinha = () => {
    fecharCelula();
    if (linha.some((c) => c !== "")) linhas.push(linha);
    linha = [];
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') {
        cel += '"';
        i++;
      } else if (c === '"') aspas = false;
      else cel += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) fecharCelula();
    else if (c === "\n") fecharLinha();
    else if (c !== "\r") cel += c;
  }
  fecharLinha();
  return linhas;
}

/** 1.234,56 → 1234.56; também aceita 1234.56. Devolve também quantas casas decimais foram escritas. */
function lerNumero(s: string): { valor: number; casas: number } | null {
  const v = s.replace(/R\$|\s/g, "");
  // F6: com ponto de milhar, o primeiro grupo não começa com 0 ("0.005" é decimal, não 5 mil centavos)
  let m = /^-?[1-9]\d{0,2}(?:\.\d{3})*(?:,(\d+))?$/.exec(v) ?? /^-?\d+(?:,(\d+))?$/.exec(v);
  if (m) return { valor: Number(v.replace(/\./g, "").replace(",", ".")), casas: m[1]?.length ?? 0 };
  m = /^-?\d+\.(\d+)$/.exec(v);
  return m ? { valor: Number(v), casas: m[1].length } : null;
}

/** 1.234,56 → 1234.56; também aceita 1234.56. Null quando não é número. */
export function lerNumeroBR(s: string): number | null {
  return lerNumero(s)?.valor ?? null;
}

/** dd/mm/aaaa → data ao meio-dia UTC (padrão do sistema). Null quando inválida. */
export function lerDataBR(s: string): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], 12));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? d : null;
}

const SIM = ["sim", "s", "true", "1", "x", "ativo"];
const NAO = ["nao", "n", "false", "0", "inativo"];

/** minúsculas, sem acento, sem espaços extras. */
const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function converter(tipo: TipoCampo, bruto: string): { valor: unknown } | { erro: string } {
  if (tipo === "texto") return { valor: bruto };
  if (bruto === "") return { valor: tipo === "booleano" ? false : null };
  if (tipo === "numero") {
    const n = lerNumeroBR(bruto);
    return n === null ? { erro: `Número inválido: ${bruto}.` } : { valor: n };
  }
  if (tipo === "dinheiro") {
    const n = lerNumero(bruto);
    if (!n) return { erro: `Valor inválido: ${bruto}.` };
    // R16: centavo é a menor unidade; mais casas seriam arredondadas em silêncio
    return n.casas > 2 ? { erro: `Valor com mais de 2 casas decimais: ${bruto}.` } : { valor: Math.round(n.valor * 100) };
  }
  if (tipo === "data") {
    const d = lerDataBR(bruto);
    return d ? { valor: d } : { erro: `Data inválida (use dd/mm/aaaa): ${bruto}.` };
  }
  const b = normalizar(bruto);
  if (SIM.includes(b)) return { valor: true };
  if (NAO.includes(b)) return { valor: false };
  return { erro: `Use sim ou não: ${bruto}.` };
}

const comoLista = (r: ResultadoValidar): { campo: string; mensagem: string }[] => (!r ? [] : typeof r === "string" ? [{ campo: "", mensagem: r }] : Array.isArray(r) ? r : [r]);

/** Lê, mapeia e valida. Linha com qualquer erro fica fora de `validas`. */
export function importar<T>(texto: string, opts: OpcoesImportar<T>): { validas: T[]; erros: ErroCsv[] } {
  const [cab, ...registros] = lerCsv(texto);
  if (!cab) return { validas: [], erros: [{ linha: 1, campo: "", mensagem: "Arquivo vazio." }] };
  const nomes = cab.map(normalizar);
  const indice = new Map<string, number>();
  const erros: ErroCsv[] = [];
  for (const c of opts.campos) {
    const aceitos = [c.chave, ...(c.apelidos ?? [])].map(normalizar);
    const i = nomes.findIndex((n) => aceitos.includes(n));
    if (i >= 0) indice.set(c.chave, i);
    else if (c.obrigatorio) erros.push({ linha: 1, campo: c.chave, mensagem: `Coluna "${c.chave}" não encontrada no arquivo.` });
  }
  if (erros.length) return { validas: [], erros };

  const validas: T[] = [];
  registros.forEach((cels, k) => {
    const linha = k + 2;
    const obj: Record<string, unknown> = {};
    const daLinha: ErroCsv[] = [];
    for (const c of opts.campos) {
      const i = indice.get(c.chave);
      const bruto = i === undefined ? "" : (cels[i] ?? "");
      if (c.obrigatorio && bruto === "") {
        daLinha.push({ linha, campo: c.chave, mensagem: "Campo obrigatório." });
        continue;
      }
      const limite = c.limite ?? LIMITES.observacao; // spec 14 (R41)
      if ((c.tipo ?? "texto") === "texto" && bruto.length > limite) {
        daLinha.push({ linha, campo: c.chave, mensagem: `No máximo ${limite} caracteres (o texto tem ${bruto.length}).` });
        continue;
      }
      const r = converter(c.tipo ?? "texto", bruto);
      if ("erro" in r) daLinha.push({ linha, campo: c.chave, mensagem: r.erro });
      else obj[c.chave] = r.valor;
    }
    if (!daLinha.length && opts.validar) daLinha.push(...comoLista(opts.validar(obj as T, linha, validas)).map((e) => ({ linha, ...e })));
    if (daLinha.length) erros.push(...daLinha);
    else validas.push(obj as T);
  });
  return { validas, erros };
}

/** Modelo para baixar: só o cabeçalho, com BOM para o Excel abrir acentos certos. */
export function modeloCsv(campos: CampoCsv[]): string {
  return `﻿${campos.map((c) => c.chave).join(";")}\r\n`;
}
