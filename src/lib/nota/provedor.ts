export type StatusNota = "PROCESSANDO" | "AUTORIZADA" | "REJEITADA" | "CANCELADA";

export interface Dps {
  referencia: string;
  competencia: Date;
  emissao: Date;
  prestador: {
    cnpj: string;
    inscricaoMunicipal: string;
    municipioIbge: string;
    simples: boolean;
  };
  tomador: {
    documento: string;
    nome: string;
    email: string;
    municipioIbge: string;
    logradouro: string;
    cep: string;
  };
  servico: {
    descricao: string;
    codigoTributacaoNacional: string;
    codigoServicoMunicipal: string;
    itemListaServico: string;
    aliquotaIss: number | null;
  };
  valor: number; // centavos
  ibsCbs: {
    cst: string;
    cClassTrib: string;
    vCBS: number;
    vIBS: number;
    tribCalc: unknown[];
  } | null;
  cobrancaExternaId?: string; // Asaas: id da cobrança da D4, quando houver
}

export interface SituacaoNota {
  status: StatusNota;
  externoId: string;
  numero: string;
  chaveAcesso: string;
  codigoVerificacao: string;
  mensagem: string;
  xmlUrl: string;
  pdfUrl: string;
}

export class ErroNota extends Error {
  constructor(
    m: string,
    public temporaria: boolean,
    public status?: number,
  ) {
    super(m);
  }
}

export interface ProvedorNota {
  testar(): Promise<{ ok: true; detalhe: string } | { ok: false; erro: string }>;
  emitir(dps: Dps): Promise<SituacaoNota>;
  consultar(referencia: string, externoId: string): Promise<SituacaoNota>;
  cancelar(referencia: string, externoId: string, motivo: string): Promise<SituacaoNota>;
  baixar(url: string): Promise<Uint8Array>; // XML ou PDF autenticado pelo provedor
}

export const TIMEOUT_NOTA_MS = 20_000;

/** Remove qualquer ocorrência do token/chave em mensagens de erro ou log. */
export function limparSegredo(texto: string, segredo: string): string {
  if (!segredo) return texto;
  return texto.split(segredo).join("[oculto]");
}

/** Formata Date como AAAA-MM-DD. */
export function formatarDataIso(data: Date): string {
  return data.toISOString().slice(0, 10);
}

/** Resolve URL relativa contra baseUrl. */
export function resolverUrl(baseUrl: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const caminho = url.startsWith("/") ? url : `/${url}`;
  return `${baseUrl.replace(/\/+$/, "")}${caminho}`;
}

/** Executa fetch com timeout e conversão de falhas de rede/tempo em ErroNota temporária. */
export async function executarFetchNota(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  rotuloProvedor: string,
  segredo = "",
): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ac.signal });
  } catch (err) {
    if (ac.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw new ErroNota(`Tempo esgotado ao comunicar com ${rotuloProvedor}.`, true);
    }
    const bruto = err instanceof Error ? err.message : String(err);
    const msg = limparSegredo(bruto, segredo);
    throw new ErroNota(`Falha de rede em ${rotuloProvedor}: ${msg}`.slice(0, 200), true);
  } finally {
    clearTimeout(timer);
  }
}

export { criarFocus } from "./focus";
export { criarAsaasNfse } from "./asaas-nfse";
