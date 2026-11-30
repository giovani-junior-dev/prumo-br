// Endpoint público de webhook do Asaas: autentica pelo cabeçalho asaas-access-token,
// limita o corpo a 64 KB e enfileira o evento sem processar na hora.
import { z } from "zod";
import { lim, lerCorpoComTeto } from "@/lib/limites";
import { receberWebhook } from "@/lib/cobranca-online/servico";

const LIMITE_CORPO_BYTES = 64 * 1024;
const textoSchema = z.string().max(...lim("json", "Corpo"));

export async function POST(req: Request) {
  const texto = await lerCorpoComTeto(req, LIMITE_CORPO_BYTES);
  if (texto === null || !textoSchema.safeParse(texto).success) {
    return Response.json({ erro: "Corpo maior que 64 KB." }, { status: 413 });
  }

  let corpo: unknown = null;
  if (texto.trim()) {
    try {
      corpo = JSON.parse(texto);
    } catch {
      corpo = null;
    }
  }

  const token = req.headers.get("asaas-access-token");
  const r = await receberWebhook(token, corpo);

  if (r.status === 401) return Response.json({ erro: "Token inválido." }, { status: 401 });
  if (r.status === 400) return Response.json({ erro: "Evento inválido." }, { status: 400 });
  return Response.json({ ok: true, ...(r.repetido ? { repetido: true } : {}) }, { status: 200 });
}
