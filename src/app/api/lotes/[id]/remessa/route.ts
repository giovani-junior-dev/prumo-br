// Arquivo de remessa do pagamento em lote [X06]: ?formato=CNAB (CNAB 240, .rem) ou PIX (CSV de Pix em lote).
// GET só baixa (não muda nada); POST, o botão da tela, também grava no lote o arquivo gerado, com auditoria.
import { requireApi, WRITE_ROLES } from "@/lib/permissoes";
import { comUsuario } from "@/lib/contexto";
import { gerarRemessa, montarRemessa } from "@/lib/servicos/compras";
import { contentDisposition } from "@/lib/exportar";

type Ctx = { params: Promise<{ id: string }> };

async function responder(req: Request, { params }: Ctx, gerar: (id: string, formato: "CNAB" | "PIX") => Promise<{ nome: string; conteudo: string; mime: string }>) {
  const user = await requireApi(WRITE_ROLES);
  if (user instanceof Response) return user;
  const { id } = await params;
  const formato = new URL(req.url).searchParams.get("formato") === "PIX" ? "PIX" : "CNAB";
  try {
    const r = await comUsuario(user, () => gerar(id, formato));
    return new Response(r.conteudo, { headers: { "Content-Type": `${r.mime}; charset=utf-8`, "Content-Disposition": contentDisposition("attachment", r.nome) } });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "Não foi possível gerar a remessa.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

export function GET(req: Request, ctx: Ctx) {
  return responder(req, ctx, montarRemessa);
}

export function POST(req: Request, ctx: Ctx) {
  return responder(req, ctx, gerarRemessa);
}
