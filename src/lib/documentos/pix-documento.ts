// Pix do documento [V28, S16]: QR Code e "Pix copia e cola" com o valor devido e o txid (número da
// fatura sem símbolos). Só fatura aprovada com saldo, com Pix ligado em Configurações → Pagamentos online.
import QRCode from "qrcode";
import { prisma, type Tx } from "@/lib/db";
import { brCode, txidPix } from "@/lib/contabil/pix";

export async function pixDoDocumento(d: { type: string; status: string; number: string; amountDue: number }, tx: Tx = prisma): Promise<{ payload: string; png: Uint8Array } | null> {
  if (d.type !== "INVOICE" || d.status !== "AUTHORISED" || d.amountDue <= 0) return null;
  const c = await tx.company.findFirst();
  if (!c?.pixEnabled || !c.pixKey) return null;
  const payload = brCode({ chave: c.pixKey, nome: c.pixName || c.name, cidade: c.pixCity || c.city, valor: d.amountDue, txid: txidPix(d.number) });
  const png = await QRCode.toBuffer(payload, { type: "png", errorCorrectionLevel: "M", margin: 1, width: 300 });
  return { payload, png: new Uint8Array(png) };
}
