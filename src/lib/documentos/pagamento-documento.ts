// Meio de pagamento do documento (Asaas ou Pix estático): usado pelo PDF e pela página pública.
import { prisma, type Tx } from "@/lib/db";
import { pixDoDocumento } from "./pix-documento";

export type PagamentoDocumento =
  | { tipo: "ASAAS"; pixPayload: string; png: Uint8Array | null; linhaDigitavel: string; invoiceUrl: string }
  | { tipo: "PIX"; payload: string; png: Uint8Array };

interface CobrancaOnlineRow {
  status: string;
  pixPayload: string;
  pixImagem: string;
  linhaDigitavel: string;
  invoiceUrl: string;
}

type TxComCobranca = Tx & {
  cobrancaOnline?: {
    findFirst(args: { where: { vigente: string; status: { in: string[] } } }): Promise<CobrancaOnlineRow | null>;
  };
};

export async function pagamentoDoDocumento(
  d: { id: string; type: string; status: string; number: string; amountDue: number },
  tx: Tx = prisma,
): Promise<PagamentoDocumento | null> {
  if (d.type !== "INVOICE" || d.status !== "AUTHORISED" || d.amountDue <= 0) return null;

  const delegate = (tx as TxComCobranca).cobrancaOnline;
  const cobranca = delegate
    ? await delegate.findFirst({ where: { vigente: d.id, status: { in: ["PENDENTE", "VENCIDA"] } } })
    : null;

  if (cobranca && (cobranca.status === "PENDENTE" || cobranca.status === "VENCIDA")) {
    const b64 = cobranca.pixImagem.replace(/^data:image\/[^;]+;base64,/, "").trim();
    const bytes = b64 ? Buffer.from(b64, "base64") : null;
    const png = bytes && bytes.length > 0 ? new Uint8Array(bytes) : null;
    return {
      tipo: "ASAAS",
      pixPayload: cobranca.pixPayload,
      png,
      linhaDigitavel: cobranca.linhaDigitavel,
      invoiceUrl: cobranca.invoiceUrl,
    };
  }

  const pix = await pixDoDocumento(d, tx);
  if (!pix) return null;
  return { tipo: "PIX", payload: pix.payload, png: pix.png };
}
