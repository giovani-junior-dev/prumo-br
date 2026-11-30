/**
 * Cliente Asaas NFS-e (/v3/invoices).
 * Documentação: https://docs.asaas.com (Notas fiscais).
 *
 * Mapeamento de campos Dps -> Asaas (/v3/invoices):
 * - dps.cobrancaExternaId                 -> payment (quando presente)
 * - dps.tomador.documento / nome          -> customer (quando não há payment)
 * - dps.servico.descricao                 -> serviceDescription / municipalServiceName
 * - dps.referencia                        -> externalReference / observations
 * - dps.valor (centavos)                  -> value (reais), deductions = 0
 * - dps.emissao                           -> effectiveDate (AAAA-MM-DD)
 * - dps.servico.codigoServicoMunicipal    -> municipalServiceCode (fallback codigoTributacaoNacional)
 * - dps.servico.aliquotaIss               -> taxes.iss (com retainIss, cofins, csll, inss, ir, pis)
 * - dps.ibsCbs                            -> ibsCbs { cst, cClassTrib, vCBS, vIBS, tribCalc }
 */

import {
  ErroNota,
  TIMEOUT_NOTA_MS,
  executarFetchNota,
  formatarDataIso,
  limparSegredo,
  resolverUrl,
  type Dps,
  type ProvedorNota,
  type SituacaoNota,
  type StatusNota,
} from "./provedor";

const BASE_SANDBOX = "https://api-sandbox.asaas.com";
const BASE_PRODUCAO = "https://api.asaas.com";

interface AsaasInvoice {
  id?: unknown;
  status?: unknown;
  statusDescription?: unknown;
  number?: unknown;
  validationCode?: unknown;
  accessKey?: unknown;
  chaveAcesso?: unknown;
  pdfUrl?: unknown;
  xmlUrl?: unknown;
}

function mapearStatusAsaas(status: unknown): StatusNota {
  switch (status) {
    case "AUTHORIZED":
      return "AUTORIZADA";
    case "ERROR":
    case "CANCELLATION_DENIED":
      return "REJEITADA";
    case "CANCELED":
      return "CANCELADA";
    case "SCHEDULED":
    case "SYNCHRONIZED":
    default:
      return "PROCESSANDO";
  }
}

function extrairDetalheErroAsaas(texto: string, chave: string): string {
  try {
    const json = JSON.parse(texto) as { errors?: Array<{ description?: unknown }> };
    if (Array.isArray(json.errors) && json.errors.length > 0) {
      const msgs = json.errors
        .map((e) => (typeof e?.description === "string" ? e.description.trim() : ""))
        .filter(Boolean);
      if (msgs.length > 0) {
        return limparSegredo(msgs.join(" · "), chave).slice(0, 300);
      }
    }
  } catch {
    // corpo não é JSON; usa o texto bruto abaixo
  }
  const limpo = limparSegredo(texto.trim(), chave);
  return (limpo || "erro sem detalhes").slice(0, 300);
}

function mapearSituacaoAsaas(inv: AsaasInvoice, chave: string): SituacaoNota {
  const status = mapearStatusAsaas(inv.status);
  const desc =
    typeof inv.statusDescription === "string" && inv.statusDescription.trim()
      ? limparSegredo(inv.statusDescription.trim(), chave)
      : "";

  return {
    status,
    externoId: String(inv.id ?? ""),
    numero: String(inv.number ?? ""),
    chaveAcesso: String(inv.accessKey ?? inv.chaveAcesso ?? ""),
    codigoVerificacao: String(inv.validationCode ?? ""),
    mensagem: desc,
    xmlUrl: String(inv.xmlUrl ?? ""),
    pdfUrl: String(inv.pdfUrl ?? ""),
  };
}

function montarCorpoAsaas(dps: Dps): Record<string, unknown> {
  const corpo: Record<string, unknown> = {
    serviceDescription: dps.servico.descricao,
    observations: `Ref: ${dps.referencia}`,
    externalReference: dps.referencia,
    value: Number((dps.valor / 100).toFixed(2)),
    deductions: 0,
    effectiveDate: formatarDataIso(dps.emissao),
    municipalServiceCode:
      dps.servico.codigoServicoMunicipal || dps.servico.codigoTributacaoNacional,
    municipalServiceName: dps.servico.descricao.slice(0, 120),
    taxes: {
      retainIss: false,
      iss: dps.servico.aliquotaIss ?? 0,
      cofins: 0,
      csll: 0,
      inss: 0,
      ir: 0,
      pis: 0,
    },
  };

  if (dps.cobrancaExternaId) {
    corpo.payment = dps.cobrancaExternaId;
  } else {
    corpo.customer = dps.tomador.documento.replace(/\D/g, "") || dps.tomador.nome;
  }

  if (dps.ibsCbs) {
    corpo.ibsCbs = {
      cst: dps.ibsCbs.cst,
      cClassTrib: dps.ibsCbs.cClassTrib,
      vCBS: Number((dps.ibsCbs.vCBS / 100).toFixed(2)),
      vIBS: Number((dps.ibsCbs.vIBS / 100).toFixed(2)),
      tribCalc: dps.ibsCbs.tribCalc,
    };
  }

  return corpo;
}

/** Cria uma instância do provedor Asaas NFS-e (/v3/invoices). */
export function criarAsaasNfse(
  cfg: { ambiente: "SANDBOX" | "PRODUCAO"; chave: string },
  opts?: { fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number },
): ProvedorNota {
  const fetchFn = opts?.fetch ?? globalThis.fetch;
  const baseUrl = (
    opts?.baseUrl ?? (cfg.ambiente === "PRODUCAO" ? BASE_PRODUCAO : BASE_SANDBOX)
  )
    .replace(/\/+$/, "")
    .replace(/\/v3$/, "");
  const timeoutMs = opts?.timeoutMs ?? TIMEOUT_NOTA_MS;

  async function requisicao<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const res = await executarFetchNota(
      fetchFn,
      `${baseUrl}${caminho}`,
      {
        method: metodo,
        headers: {
          access_token: cfg.chave,
          "User-Agent": "Prumo",
          "Content-Type": "application/json",
        },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      },
      timeoutMs,
      "o Asaas",
      cfg.chave,
    );

    const texto = await res.text();
    if (!res.ok) {
      const temporaria = res.status === 429 || res.status >= 500;
      const detalhe = extrairDetalheErroAsaas(texto, cfg.chave);
      throw new ErroNota(`Asaas respondeu ${res.status}: ${detalhe}`, temporaria, res.status);
    }

    if (!texto.trim()) return {} as T;
    return JSON.parse(texto) as T;
  }

  return {
    async testar() {
      try {
        await requisicao<{ object?: unknown }>("GET", "/v3/invoices?limit=1");
        return { ok: true, detalhe: "Autenticado no Asaas" };
      } catch (err) {
        const msg = limparSegredo(err instanceof Error ? err.message : String(err), cfg.chave);
        return { ok: false, erro: msg };
      }
    },

    async emitir(dps: Dps): Promise<SituacaoNota> {
      const criada = await requisicao<AsaasInvoice>("POST", "/v3/invoices", montarCorpoAsaas(dps));
      const id = String(criada.id ?? "");
      if (!id) {
        return mapearSituacaoAsaas(criada, cfg.chave);
      }
      const autorizada = await requisicao<AsaasInvoice>(
        "POST",
        `/v3/invoices/${encodeURIComponent(id)}/authorize`,
      );
      return mapearSituacaoAsaas(autorizada, cfg.chave);
    },

    async consultar(_referencia: string, externoId: string): Promise<SituacaoNota> {
      const inv = await requisicao<AsaasInvoice>(
        "GET",
        `/v3/invoices/${encodeURIComponent(externoId)}`,
      );
      return mapearSituacaoAsaas(inv, cfg.chave);
    },

    async cancelar(_referencia: string, externoId: string, motivo: string): Promise<SituacaoNota> {
      const inv = await requisicao<AsaasInvoice>(
        "POST",
        `/v3/invoices/${encodeURIComponent(externoId)}/cancel`,
        { observations: motivo },
      );
      return mapearSituacaoAsaas(inv, cfg.chave);
    },

    async baixar(url: string): Promise<Uint8Array> {
      const destino = resolverUrl(baseUrl, url);
      const res = await executarFetchNota(
        fetchFn,
        destino,
        {
          method: "GET",
          headers: {
            access_token: cfg.chave,
            "User-Agent": "Prumo",
          },
        },
        timeoutMs,
        "o Asaas",
        cfg.chave,
      );
      if (!res.ok) {
        const temporaria = res.status === 429 || res.status >= 500;
        const detalhe = extrairDetalheErroAsaas(await res.text(), cfg.chave);
        throw new ErroNota(`Asaas respondeu ${res.status}: ${detalhe}`, temporaria, res.status);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
