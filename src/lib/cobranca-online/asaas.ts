import {
  ErroProvedor,
  TempoEsgotado,
  type CobrancaExterna,
  type DadosPagamento,
  type EventoLido,
  type ProvedorCobranca,
  type StatusExterno,
  type TipoEvento,
} from "./provedor";

const BASE_SANDBOX = "https://api-sandbox.asaas.com/v3";
const BASE_PRODUCAO = "https://api.asaas.com/v3";
const TIMEOUT_PADRAO_MS = 15_000;

interface AsaasPayment {
  id?: unknown;
  status?: unknown;
  deleted?: unknown;
  value?: unknown;
  netValue?: unknown;
  externalReference?: unknown;
  invoiceUrl?: unknown;
  paymentDate?: unknown;
  clientPaymentDate?: unknown;
}

function limparChave(texto: string, chave: string): string {
  if (!chave) return texto;
  return texto.split(chave).join("[oculto]");
}

function mapearStatus(status: unknown, deleted: unknown): StatusExterno {
  if (deleted === true) return "CANCELADA";
  switch (status) {
    case "OVERDUE":
      return "VENCIDA";
    case "RECEIVED":
    case "CONFIRMED":
    case "RECEIVED_IN_CASH":
      return "RECEBIDA";
    case "REFUNDED":
    case "REFUND_REQUESTED":
      return "ESTORNADA";
    case "PENDING":
    default:
      return "PENDENTE";
  }
}

function paraCentavos(valor: unknown): number {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function mapearCobranca(p: AsaasPayment, fallbackRef = ""): CobrancaExterna {
  return {
    externoId: String(p.id ?? ""),
    status: mapearStatus(p.status, p.deleted),
    valor: paraCentavos(p.value),
    referencia: String(p.externalReference ?? fallbackRef),
    invoiceUrl: String(p.invoiceUrl ?? ""),
  };
}

function mapearTipoEvento(evento: string): TipoEvento {
  switch (evento) {
    case "PAYMENT_RECEIVED":
    case "PAYMENT_CONFIRMED":
      return "RECEBIDA";
    case "PAYMENT_OVERDUE":
      return "VENCIDA";
    case "PAYMENT_REFUNDED":
      return "ESTORNADA";
    case "PAYMENT_DELETED":
      return "CANCELADA";
    default:
      return "OUTRO";
  }
}

function extrairDetalheErro(texto: string, chave: string): string {
  let detalhe = "";
  try {
    const json = JSON.parse(texto) as { errors?: Array<{ description?: unknown }> };
    const desc = json?.errors?.[0]?.description;
    if (typeof desc === "string" && desc.trim()) {
      detalhe = desc.trim();
    }
  } catch {
    // corpo não é JSON; usa o texto bruto abaixo
  }
  if (!detalhe) {
    detalhe = texto.trim();
  }
  const limpo = limparChave(detalhe, chave);
  return (limpo || "erro sem detalhes").slice(0, 200);
}

/**
 * Cria uma instância do provedor Asaas v3 usando `fetch`.
 */
export function criarAsaas(
  cfg: { ambiente: "SANDBOX" | "PRODUCAO"; chave: string },
  opts?: { fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number },
): ProvedorCobranca {
  const fetchFn = opts?.fetch ?? globalThis.fetch;
  const baseUrl = (
    opts?.baseUrl ?? (cfg.ambiente === "PRODUCAO" ? BASE_PRODUCAO : BASE_SANDBOX)
  ).replace(/\/+$/, "");
  const timeoutMs = opts?.timeoutMs ?? TIMEOUT_PADRAO_MS;

  async function requisicao<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchFn(`${baseUrl}${caminho}`, {
        method: metodo,
        headers: {
          access_token: cfg.chave,
          "User-Agent": "Prumo",
          "Content-Type": "application/json",
        },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        signal: ac.signal,
      });
    } catch (err) {
      if (ac.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        throw new TempoEsgotado("Tempo esgotado ao comunicar com o Asaas.", true);
      }
      const msg = limparChave(err instanceof Error ? err.message : String(err), cfg.chave);
      throw new ErroProvedor(`Falha de rede no Asaas: ${msg}`.slice(0, 200), true);
    } finally {
      clearTimeout(timer);
    }

    const texto = await res.text();
    if (!res.ok) {
      const temporaria = res.status === 429 || res.status >= 500;
      const detalhe = extrairDetalheErro(texto, cfg.chave);
      throw new ErroProvedor(`Asaas respondeu ${res.status}: ${detalhe}`, temporaria, res.status);
    }

    if (!texto.trim()) return {} as T;
    return JSON.parse(texto) as T;
  }

  return {
    async testar() {
      try {
        const res = await requisicao<{ name?: unknown; email?: unknown }>("GET", "/myAccount");
        const conta = String(res.name || res.email || "");
        return { ok: true, conta };
      } catch (err) {
        const msg = limparChave(err instanceof Error ? err.message : String(err), cfg.chave);
        return { ok: false, erro: msg };
      }
    },

    async buscarOuCriarCliente(c) {
      const cpfCnpj = c.documento.replace(/\D/g, "");
      if (cpfCnpj) {
        const busca = await requisicao<{ data?: Array<{ id?: unknown }> }>(
          "GET",
          `/customers?cpfCnpj=${encodeURIComponent(cpfCnpj)}`,
        );
        const existente = busca.data?.[0]?.id;
        if (existente) return String(existente);
      }
      const criado = await requisicao<{ id?: unknown }>("POST", "/customers", {
        name: c.nome,
        cpfCnpj,
        email: c.email,
        externalReference: c.referencia,
      });
      return String(criado.id ?? "");
    },

    async criarCobranca(i) {
      const p = await requisicao<AsaasPayment>("POST", "/payments", {
        customer: i.clienteId,
        billingType: "UNDEFINED",
        value: Number((i.valor / 100).toFixed(2)),
        dueDate: i.vencimento.toISOString().slice(0, 10),
        description: i.descricao,
        externalReference: i.referencia,
      });
      return mapearCobranca(p, i.referencia);
    },

    async buscarPorReferencia(referencia) {
      const res = await requisicao<{ data?: AsaasPayment[] }>(
        "GET",
        `/payments?externalReference=${encodeURIComponent(referencia)}`,
      );
      return Array.isArray(res.data) ? res.data.map((p) => mapearCobranca(p)) : [];
    },

    async dadosDePagamento(externoId): Promise<DadosPagamento> {
      const id = encodeURIComponent(externoId);
      const [cobranca, pix, boleto] = await Promise.all([
        requisicao<AsaasPayment>("GET", `/payments/${id}`).catch(() => null),
        requisicao<{ payload?: unknown; encodedImage?: unknown }>("GET", `/payments/${id}/pixQrCode`).catch(
          () => null,
        ),
        requisicao<{ identificationField?: unknown }>("GET", `/payments/${id}/identificationField`).catch(
          () => null,
        ),
      ]);
      return {
        pixPayload: typeof pix?.payload === "string" ? pix.payload : "",
        pixImagem: typeof pix?.encodedImage === "string" ? pix.encodedImage : "",
        linhaDigitavel: typeof boleto?.identificationField === "string" ? boleto.identificationField : "",
        invoiceUrl: typeof cobranca?.invoiceUrl === "string" ? cobranca.invoiceUrl : "",
      };
    },

    async cancelar(externoId) {
      await requisicao("DELETE", `/payments/${encodeURIComponent(externoId)}`);
    },

    async estornar(externoId) {
      await requisicao("POST", `/payments/${encodeURIComponent(externoId)}/refund`, {});
    },

    lerEvento(corpo: unknown): EventoLido | null {
      if (!corpo || typeof corpo !== "object") return null;
      const obj = corpo as { id?: unknown; event?: unknown; payment?: unknown };
      if (typeof obj.id !== "string" || !obj.id) return null;
      if (!obj.payment || typeof obj.payment !== "object") return null;
      const payment = obj.payment as AsaasPayment;
      if (typeof payment.id !== "string" || !payment.id) return null;

      const tipoOriginal = typeof obj.event === "string" ? obj.event : "";
      const rawData = payment.clientPaymentDate ?? payment.paymentDate;
      let pagoEm: Date | null = null;
      if (typeof rawData === "string" && rawData.trim()) {
        const d = new Date(rawData);
        if (!Number.isNaN(d.getTime())) pagoEm = d;
      }

      return {
        eventoId: obj.id,
        tipo: mapearTipoEvento(tipoOriginal),
        tipoOriginal,
        externoId: payment.id,
        referencia: typeof payment.externalReference === "string" ? payment.externalReference : "",
        valor: paraCentavos(payment.value),
        valorLiquido: payment.netValue != null ? paraCentavos(payment.netValue) : 0,
        pagoEm,
      };
    },
  };
}
