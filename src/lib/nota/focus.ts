/**
 * Cliente Focus NFe — NFS-e Padrão Nacional (/v2/nfsen).
 * Documentação: https://focusnfe.com.br/doc/ (seção NFS-e Nacional).
 *
 * Mapeamento de campos Dps -> Focus NFe (/v2/nfsen):
 * - dps.referencia                        -> query ?ref=<referencia>
 * - dps.emissao                           -> data_emissao (ISO-8601)
 * - dps.competencia                       -> data_competencia (AAAA-MM-DD)
 * - dps.prestador.cnpj                    -> cnpj_prestador (somente dígitos)
 * - dps.prestador.inscricaoMunicipal      -> inscricao_municipal_prestador
 * - dps.prestador.municipioIbge           -> codigo_municipio_emissora / codigo_municipio_prestacao
 * - dps.prestador.simples                 -> optante_simples_nacional
 * - dps.tomador.documento                 -> cpf_tomador (11 dígitos) ou cnpj_tomador (14 dígitos)
 * - dps.tomador.nome                      -> razao_social_tomador
 * - dps.tomador.email                     -> email_tomador
 * - dps.tomador.municipioIbge             -> codigo_municipio_tomador
 * - dps.tomador.logradouro                -> logradouro_tomador
 * - dps.tomador.cep                       -> cep_tomador (somente dígitos)
 * - dps.servico.descricao                 -> descricao_servico
 * - dps.servico.codigoTributacaoNacional  -> codigo_tributacao_nacional_iss (cTribNac, 6 dígitos)
 * - dps.servico.codigoServicoMunicipal    -> codigo_tributacao_municipal_iss
 * - dps.servico.itemListaServico          -> item_lista_servico
 * - dps.servico.aliquotaIss               -> aliquota_iss
 * - dps.valor (centavos)                  -> valor_servico (reais)
 * - dps.ibsCbs                            -> ibs_cbs { cst, c_class_trib, v_cbs, v_ibs, trib_calc }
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

const BASE_HOMOLOGACAO = "https://homologacao.focusnfe.com.br";
const BASE_PRODUCAO = "https://api.focusnfe.com.br";

interface FocusErroItem {
  codigo?: unknown;
  mensagem?: unknown;
}

interface FocusResposta {
  ref?: unknown;
  id?: unknown;
  status?: unknown;
  numero?: unknown;
  numero_nfse?: unknown;
  chave_nfse?: unknown;
  chave_acesso?: unknown;
  codigo_verificacao?: unknown;
  caminho_xml_nota_fiscal?: unknown;
  url_xml?: unknown;
  caminho_danfse?: unknown;
  url_danfse?: unknown;
  url_pdf?: unknown;
  mensagem?: unknown;
  erros?: unknown;
}

function authBasic(chave: string): string {
  return `Basic ${Buffer.from(`${chave}:`).toString("base64")}`;
}

function soDigitos(v: string): string {
  return v.replace(/\D/g, "");
}

function mapearStatusFocus(status: unknown): StatusNota {
  switch (status) {
    case "autorizado":
      return "AUTORIZADA";
    case "erro_autorizacao":
      return "REJEITADA";
    case "cancelado":
      return "CANCELADA";
    case "processando_autorizacao":
    default:
      return "PROCESSANDO";
  }
}

function extrairErrosFocus(erros: unknown, chave: string): string {
  if (!Array.isArray(erros) || erros.length === 0) return "";
  const partes = erros
    .map((item) => {
      const e = item as FocusErroItem;
      const msg = typeof e?.mensagem === "string" ? e.mensagem.trim() : "";
      const cod = typeof e?.codigo === "string" ? e.codigo.trim() : "";
      if (msg && cod) return `${cod}: ${msg}`;
      return msg || cod;
    })
    .filter((s): s is string => Boolean(s));
  return limparSegredo(partes.join(" · "), chave);
}

function extrairDetalheErroHttp(texto: string, chave: string): string {
  try {
    const json = JSON.parse(texto) as FocusResposta;
    const deErros = extrairErrosFocus(json.erros, chave);
    if (deErros) return deErros.slice(0, 300);
    if (typeof json.mensagem === "string" && json.mensagem.trim()) {
      return limparSegredo(json.mensagem.trim(), chave).slice(0, 300);
    }
  } catch {
    // corpo não é JSON; usa o texto bruto abaixo
  }
  const limpo = limparSegredo(texto.trim(), chave);
  return (limpo || "erro sem detalhes").slice(0, 300);
}

function mapearSituacaoFocus(data: FocusResposta, chave: string, fallbackRef: string): SituacaoNota {
  const status = mapearStatusFocus(data.status);
  const errosMsg = extrairErrosFocus(data.erros, chave);
  const msgSimples =
    typeof data.mensagem === "string" && data.mensagem.trim()
      ? limparSegredo(data.mensagem.trim(), chave)
      : "";
  const chaveAcesso = String(data.chave_nfse ?? data.chave_acesso ?? "");
  const externoId = String(data.id ?? (chaveAcesso || (data.ref ?? fallbackRef)));

  return {
    status,
    externoId,
    numero: String(data.numero ?? data.numero_nfse ?? ""),
    chaveAcesso,
    codigoVerificacao: String(data.codigo_verificacao ?? ""),
    mensagem: errosMsg || msgSimples,
    xmlUrl: String(data.caminho_xml_nota_fiscal ?? data.url_xml ?? ""),
    pdfUrl: String(data.caminho_danfse ?? data.url_danfse ?? data.url_pdf ?? ""),
  };
}

function montarCorpoFocus(dps: Dps): Record<string, unknown> {
  const docTomador = soDigitos(dps.tomador.documento);
  const corpo: Record<string, unknown> = {
    data_emissao: dps.emissao.toISOString(),
    data_competencia: formatarDataIso(dps.competencia),
    codigo_municipio_emissora: dps.prestador.municipioIbge,
    codigo_municipio_prestacao: dps.prestador.municipioIbge,
    cnpj_prestador: soDigitos(dps.prestador.cnpj),
    optante_simples_nacional: dps.prestador.simples,
    razao_social_tomador: dps.tomador.nome,
    codigo_municipio_tomador: dps.tomador.municipioIbge,
    logradouro_tomador: dps.tomador.logradouro,
    cep_tomador: soDigitos(dps.tomador.cep),
    descricao_servico: dps.servico.descricao,
    codigo_tributacao_nacional_iss: dps.servico.codigoTributacaoNacional,
    valor_servico: Number((dps.valor / 100).toFixed(2)),
  };

  if (dps.prestador.inscricaoMunicipal) {
    corpo.inscricao_municipal_prestador = dps.prestador.inscricaoMunicipal;
  }
  if (docTomador.length === 11) {
    corpo.cpf_tomador = docTomador;
  } else if (docTomador) {
    corpo.cnpj_tomador = docTomador;
  }
  if (dps.tomador.email) {
    corpo.email_tomador = dps.tomador.email;
  }
  if (dps.servico.codigoServicoMunicipal) {
    corpo.codigo_tributacao_municipal_iss = dps.servico.codigoServicoMunicipal;
  }
  if (dps.servico.itemListaServico) {
    corpo.item_lista_servico = dps.servico.itemListaServico;
  }
  if (dps.servico.aliquotaIss !== null) {
    corpo.aliquota_iss = dps.servico.aliquotaIss;
  }
  if (dps.ibsCbs) {
    corpo.ibs_cbs = {
      cst: dps.ibsCbs.cst,
      c_class_trib: dps.ibsCbs.cClassTrib,
      v_cbs: Number((dps.ibsCbs.vCBS / 100).toFixed(2)),
      v_ibs: Number((dps.ibsCbs.vIBS / 100).toFixed(2)),
      trib_calc: dps.ibsCbs.tribCalc,
    };
  }

  return corpo;
}

/** Cria uma instância do provedor Focus NFe (NFS-e Nacional). */
export function criarFocus(
  cfg: { ambiente: "HOMOLOGACAO" | "PRODUCAO"; chave: string },
  opts?: { fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number },
): ProvedorNota {
  const fetchFn = opts?.fetch ?? globalThis.fetch;
  const baseUrl = (
    opts?.baseUrl ?? (cfg.ambiente === "PRODUCAO" ? BASE_PRODUCAO : BASE_HOMOLOGACAO)
  ).replace(/\/+$/, "");
  const timeoutMs = opts?.timeoutMs ?? TIMEOUT_NOTA_MS;
  const auth = authBasic(cfg.chave);

  async function requisicao(
    metodo: string,
    caminho: string,
    corpo?: unknown,
  ): Promise<{ status: number; texto: string }> {
    const headers: Record<string, string> = {
      Authorization: auth,
    };
    if (corpo !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const res = await executarFetchNota(
      fetchFn,
      `${baseUrl}${caminho}`,
      {
        method: metodo,
        headers,
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      },
      timeoutMs,
      "a Focus NFe",
      cfg.chave,
    );

    const texto = await res.text();
    if (!res.ok) {
      const temporaria = res.status === 429 || res.status >= 500;
      const detalhe = extrairDetalheErroHttp(texto, cfg.chave);
      throw new ErroNota(`Focus NFe respondeu ${res.status}: ${detalhe}`, temporaria, res.status);
    }

    return { status: res.status, texto };
  }

  return {
    async testar() {
      try {
        const res = await executarFetchNota(
          fetchFn,
          `${baseUrl}/v2/nfsen/teste-autenticacao-inexistente`,
          {
            method: "GET",
            headers: { Authorization: auth },
          },
          timeoutMs,
          "a Focus NFe",
          cfg.chave,
        );
        if (res.status === 404 || res.ok) {
          return { ok: true, detalhe: "ok, autenticado" };
        }
        const texto = await res.text();
        const detalhe = extrairDetalheErroHttp(texto, cfg.chave);
        return { ok: false, erro: `Focus NFe respondeu ${res.status}: ${detalhe}` };
      } catch (err) {
        const msg = limparSegredo(err instanceof Error ? err.message : String(err), cfg.chave);
        return { ok: false, erro: msg };
      }
    },

    async emitir(dps: Dps): Promise<SituacaoNota> {
      const { texto } = await requisicao(
        "POST",
        `/v2/nfsen?ref=${encodeURIComponent(dps.referencia)}`,
        montarCorpoFocus(dps),
      );
      const data = texto.trim() ? (JSON.parse(texto) as FocusResposta) : {};
      return mapearSituacaoFocus(data, cfg.chave, dps.referencia);
    },

    async consultar(referencia: string): Promise<SituacaoNota> {
      const { texto } = await requisicao("GET", `/v2/nfsen/${encodeURIComponent(referencia)}`);
      const data = texto.trim() ? (JSON.parse(texto) as FocusResposta) : {};
      return mapearSituacaoFocus(data, cfg.chave, referencia);
    },

    async cancelar(referencia: string, _externoId: string, motivo: string): Promise<SituacaoNota> {
      const { texto } = await requisicao(
        "DELETE",
        `/v2/nfsen/${encodeURIComponent(referencia)}`,
        { justificativa: motivo },
      );
      const data = texto.trim() ? (JSON.parse(texto) as FocusResposta) : {};
      return mapearSituacaoFocus(data, cfg.chave, referencia);
    },

    async baixar(url: string): Promise<Uint8Array> {
      const destino = resolverUrl(baseUrl, url);
      const res = await executarFetchNota(
        fetchFn,
        destino,
        {
          method: "GET",
          headers: { Authorization: auth },
        },
        timeoutMs,
        "a Focus NFe",
        cfg.chave,
      );
      if (!res.ok) {
        const temporaria = res.status === 429 || res.status >= 500;
        const detalhe = extrairDetalheErroHttp(await res.text(), cfg.chave);
        throw new ErroNota(`Focus NFe respondeu ${res.status}: ${detalhe}`, temporaria, res.status);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
