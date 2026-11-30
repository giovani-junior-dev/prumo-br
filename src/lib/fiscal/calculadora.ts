// Cliente HTTP das calculadoras oficiais da Receita (fiscal-reforma).
//
// Regime regular: github.com/ReceitaFederal/calculadora-rtc-regime-regular, tag 1.7.2 (MIT).
//   POST {base}/calculadora/observabilidade/regime-geral · GET {base}/calculadora/dados-abertos/versao ·
//   GET {base}/calculadora/dados-abertos/{ncm,nbs,situacoes-tributarias/cbs-ibs,classificacoes-tributarias/cbs-ibs}.
// Simples Nacional: github.com/ReceitaFederal/calculadora-rtc-simples-nacional, tag 1.0.2 (MIT).
//   POST {base}/calculadora/observabilidade/simples-nacional · GET {base}/versao.
// O corpo do Simples segue o OperacaoSimplesInput da tag 1.0.2; valores aceitos, conforme o
// código-fonte da tag e gate: tpDoc "55" (NF-e) ou "65" (NFC-e), CRT "1" (Simples Nacional), sem tpRegimeIBSCBS.
// Nenhuma chamada calcula tributo aqui: o resultado vem pronto da calculadora.
import type { Env } from "@/lib/endereco";

export type EstadoItem = "CALCULADO" | "CALCULO_SIMULADO" | "INCONSISTENCIA_ENTRADA" | "NAO_IMPLEMENTADO" | "FALHA_TECNICA";

export interface ItemOperacao {
  numero: number;
  ncm?: string;
  nbs?: string;
  cst: string;
  cClassTrib: string;
  baseCalculo: number;
  cAtivSN?: string;
}

export interface Operacao {
  id: string;
  data: Date;
  municipio: number;
  uf: string;
  itens: ItemOperacao[];
}

export interface ResultadoItem {
  numero: number;
  estado: EstadoItem;
  tribCalc: unknown;
  vCBS: number;
  vIBS: number;
  vIS: number;
  erro: string;
}

export interface Resultado {
  itens: ResultadoItem[];
  simulado: boolean;
  versao: string;
}

export class CalculadoraFora extends Error {}

export type OpcoesFetch = { fetch?: typeof fetch };

/** env.CALCULADORA_URL e CALCULADORA_SN_URL valem mais que os campos da empresa; vazio = não configurada. */
export function urlsCalculadora(
  empresa: { calculadoraUrl: string; calculadoraSnUrl: string },
  env?: Env,
): { regular: string; simples: string } {
  return {
    regular: env?.CALCULADORA_URL || empresa.calculadoraUrl,
    simples: env?.CALCULADORA_SN_URL || empresa.calculadoraSnUrl,
  };
}

function fetchComTempo(base: string, opts?: OpcoesFetch): { f: typeof fetch; signal: AbortSignal } {
  return { f: opts?.fetch ?? fetch, signal: AbortSignal.timeout(10_000) };
}

async function pedir(base: string, caminho: string, opts?: OpcoesFetch): Promise<Response> {
  const { f, signal } = fetchComTempo(base, opts);
  let res: Response;
  try {
    res = await f(`${base}${caminho}`, { signal });
  } catch (e) {
    throw new CalculadoraFora(`Calculadora da reforma fora do ar: ${(e as Error).message}.`);
  }
  if (!res.ok) {
    throw new CalculadoraFora(`Calculadora da reforma fora do ar: HTTP ${res.status}.`);
  }
  return res;
}

async function corpoJson(base: string, res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new CalculadoraFora(`Calculadora da reforma fora do ar: resposta sem JSON (${base}).`);
  }
}

/** ISO do instante com fuso -03:00, como a calculadora espera o dhFatoGerador. */
function dhFatoGerador(data: Date): string {
  return `${new Date(data.getTime() - 3 * 3_600_000).toISOString().slice(0, 19)}-03:00`;
}

function numeroDoItem(o: Record<string, unknown>, indice: number): number {
  const n = o.nObj ?? o.numero ?? o.numeroItem;
  if (typeof n === "number" && Number.isFinite(n)) return n;
  if (typeof n === "string" && n.trim() !== "") {
    const parsed = Number(n);
    if (Number.isFinite(parsed)) return parsed;
  }
  return indice + 1;
}

function valor(o: unknown, caminho: string[]): number {
  let v: unknown = o;
  for (const c of caminho) {
    if (typeof v !== "object" || v === null) return 0;
    v = (v as Record<string, unknown>)[c];
  }
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function lerResultado(j: unknown, cabecalho: Headers | null): Resultado {
  const objetos = Array.isArray(j) ? j : ((j as Record<string, unknown>)?.objetos ?? []);
  const itens: ResultadoItem[] = (objetos as Record<string, unknown>[]).map((o, i) => ({
    numero: numeroDoItem(o, i),
    estado: (o.estadoItem ?? "FALHA_TECNICA") as EstadoItem,
    tribCalc: o.tribCalc ?? null,
    vCBS: valor(o, ["tribCalc", "IBSCBS", "gIBSCBS", "gCBS", "vCBS"]) || valor(o, ["tribCalc", "vCBSSN"]),
    vIBS: valor(o, ["tribCalc", "IBSCBS", "gIBSCBS", "vIBS"]) || valor(o, ["tribCalc", "vIBSSN"]),
    vIS: valor(o, ["tribCalc", "IS", "vIS"]) || valor(o, ["tribCalc", "IS", "valor"]),
    erro: valor0(o) ? String(valor0(o)) : "",
  }));
  const simulado =
    itens.some((i) => i.estado === "CALCULO_SIMULADO") ||
    (cabecalho?.get("x-warning-dados-simulados") != null);
  return { itens, simulado, versao: String((j as Record<string, unknown>)?.versao ?? (j as Record<string, unknown>)?.versaoApp ?? (j as Record<string, unknown>)?.appVersion ?? "desconhecida") };
}

function valor0(o: Record<string, unknown>): unknown {
  const erros = o.erros;
  if (Array.isArray(erros) && erros.length > 0) {
    const d = (erros[0] as Record<string, unknown>).detail;
    if (d != null) return d;
  }
  return null;
}

/** Corpo do regime regular. aliquotasNominais vai só quando o ano do fato gerador for ≥ 2027
 * (em 2026 a calculadora proíbe o campo). */
function corpoRegular(op: Operacao, nominais: { cbs: number; ibsUf: number; ibsMun: number } | null): unknown {
  const comNominais = nominais !== null && op.data.getUTCFullYear() >= 2027;
  return {
    id: op.id,
    versao: "1.0.0",
    dhFatoGerador: dhFatoGerador(op.data),
    municipio: op.municipio,
    uf: op.uf,
    itens: op.itens.map((it) => ({
      numero: it.numero,
      ...(it.ncm ? { ncm: it.ncm } : {}),
      ...(it.nbs ? { nbs: it.nbs } : {}),
      cst: it.cst,
      cClassTrib: it.cClassTrib,
      baseCalculo: it.baseCalculo,
      ...(comNominais ? { aliquotasNominais: { cbs: nominais!.cbs, ibsEstadual: nominais!.ibsUf, ibsMunicipal: nominais!.ibsMun } } : {}),
    })),
  };
}

/** Corpo do Simples Nacional (OperacaoSimplesInput da tag 1.0.2): pIBSSN e pCBSSN por item. */
function corpoSimples(op: Operacao, efetivas: { pCBSSN: number; pIBSSN: number }): unknown {
  return {
    id: op.id,
    versao: "1.0.0",
    data: op.data.toISOString().slice(0, 10),
    tpDoc: "55",
    CRT: "1",
    municipio: op.municipio,
    uf: op.uf,
    itens: op.itens.map((it) => ({
      numero: it.numero,
      ...(it.ncm ? { ncm: it.ncm } : {}),
      ...(it.nbs ? { nbs: it.nbs } : {}),
      cst: it.cst,
      cClassTrib: it.cClassTrib,
      baseCalculo: it.baseCalculo.toFixed(2),
      valorImpostoSeletivo: "0.00",
      cAtivSN: it.cAtivSN,
      pCBSSN: efetivas.pCBSSN.toFixed(2),
      pIBSSN: efetivas.pIBSSN.toFixed(2),
    })),
  };
}

async function postCalcular(base: string, caminho: string, corpo: unknown, opts?: OpcoesFetch): Promise<Resultado> {
  const { f, signal } = fetchComTempo(base, opts);
  let res: Response;
  try {
    res = await f(`${base}${caminho}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo), signal });
  } catch (e) {
    throw new CalculadoraFora(`Calculadora da reforma fora do ar: ${(e as Error).message}.`);
  }
  if (!res.ok) {
    throw new CalculadoraFora(`Calculadora da reforma fora do ar: HTTP ${res.status}.`);
  }
  const j = await corpoJson(base, res);
  return lerResultado(j, res.headers);
}

export async function versaoCalculadora(base: string, tipo: "REGULAR" | "SIMPLES", opts?: OpcoesFetch): Promise<string> {
  const res = await pedir(base, tipo === "REGULAR" ? "/calculadora/dados-abertos/versao" : "/versao", opts);
  const j = (await corpoJson(base, res)) as Record<string, unknown> | null;
  if (j === null || typeof j !== "object") return "desconhecida";
  const status = j.status;
  const deStatus = typeof status === "object" && status !== null ? (status as Record<string, unknown>) : null;
  const v = j.versaoApp ?? j.versao ?? j.version ?? j.appVersion ?? deStatus?.versao ?? deStatus?.version;
  return v == null ? "desconhecida" : String(v);
}

export async function calcularRegular(
  base: string,
  op: Operacao,
  nominais: { cbs: number; ibsUf: number; ibsMun: number } | null,
  opts?: OpcoesFetch,
): Promise<Resultado> {
  return postCalcular(base, "/calculadora/observabilidade/regime-geral", corpoRegular(op, nominais), opts);
}

export async function calcularSimples(
  base: string,
  op: Operacao,
  efetivas: { pCBSSN: number; pIBSSN: number },
  opts?: OpcoesFetch,
): Promise<Resultado> {
  return postCalcular(base, "/calculadora/observabilidade/simples-nacional", corpoSimples(op, efetivas), opts);
}

const LIMITE_LISTA = 50;

function listaDe(j: unknown): Record<string, unknown>[] {
  if (Array.isArray(j)) return j as Record<string, unknown>[];
  const o = j as Record<string, unknown> | null;
  if (o && typeof o === "object") {
    const v = o.objetos ?? o.conteudo ?? o.dados;
    if (Array.isArray(v)) return v as Record<string, unknown>[];
    if ("codigo" in o || "descricao" in o) return [o];
  }
  return [];
}

function codigoDescricao(o: Record<string, unknown>): { codigo: string; descricao: string } {
  return {
    codigo: String(o.codigo ?? o.Codigo ?? o.cod ?? ""),
    descricao: String(o.descricao ?? o.Descricao ?? o.nome ?? ""),
  };
}

const CAMINHO_DADOS_ABERTOS: Record<"ncm" | "nbs" | "cst" | "classtrib", string> = {
  ncm: "/calculadora/dados-abertos/ncm",
  nbs: "/calculadora/dados-abertos/nbs",
  cst: "/calculadora/dados-abertos/situacoes-tributarias/cbs-ibs",
  classtrib: "/calculadora/dados-abertos/classificacoes-tributarias/cbs-ibs",
};

export async function buscarDadosAbertos(
  base: string,
  tipo: "ncm" | "nbs" | "cst" | "classtrib",
  q: string,
  data: Date,
  opts?: OpcoesFetch,
): Promise<{ codigo: string; descricao: string }[]> {
  const dataStr = data.toISOString().slice(0, 10);
  const caminho = CAMINHO_DADOS_ABERTOS[tipo];
  const codigo = q.trim();
  const alvo =
    tipo === "ncm" || tipo === "nbs"
      ? `${caminho}?${tipo}=${encodeURIComponent(codigo)}&data=${dataStr}`
      : `${caminho}?data=${dataStr}`;
  const res = await pedir(base, alvo, opts);
  const j = await corpoJson(base, res);
  if (tipo === "ncm" || tipo === "nbs") {
    if (!codigo || typeof j !== "object" || j === null || Array.isArray(j)) return [];
    const o = j as Record<string, unknown>;
    const desc = tipo === "ncm" ? (o.subitem ?? o.descricao ?? o.Descricao ?? o.nome) : (o.item ?? o.descricao ?? o.Descricao ?? o.nome);
    const descricao = desc == null ? "" : String(desc);
    const codRet = o.codigo ?? o.Codigo ?? o.cod;
    if (!descricao || (codRet != null && String(codRet) !== codigo)) return [];
    return [{ codigo, descricao }];
  }
  const lista = listaDe(j).map(codigoDescricao);
  const t = codigo.toLowerCase();
  const semFiltro = t === "";
  return lista
    .filter((i) => semFiltro || i.codigo.toLowerCase().includes(t) || i.descricao.toLowerCase().includes(t))
    .slice(0, LIMITE_LISTA);
}
