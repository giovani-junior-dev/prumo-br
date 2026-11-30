// Busca nas tabelas de dados abertos da calculadora da reforma (NCM, NBS, CST e cClassTrib).
// GET /api/fiscal/dados-abertos/[tipo]?q=<texto>&data=AAAA-MM-DD — só papel de escrita.
// Com a calculadora desligada ou fora: 503 { erro: "Calculadora da reforma indisponível: digite o código." }
import { requireApi, WRITE_ROLES } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { parseDate, today } from "@/lib/contabil/datas";
import { buscarDadosAbertos, urlsCalculadora } from "@/lib/fiscal/calculadora";

const TIPOS = ["ncm", "nbs", "cst", "classtrib"] as const;
type Tipo = (typeof TIPOS)[number];

const INDISPONIVEL = { erro: "Calculadora da reforma indisponível: digite o código." };

export async function GET(req: Request, ctx: { params: Promise<{ tipo: string }> }) {
  const user = await requireApi(WRITE_ROLES);
  if (user instanceof Response) return user;
  const { tipo } = await ctx.params;
  if (!TIPOS.includes(tipo as Tipo)) return Response.json({ erro: "Tipo de busca desconhecido." }, { status: 404 });
  const tipoValido = tipo as Tipo;
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (!q) return Response.json({ itens: [] });
  const data = parseDate(url.searchParams.get("data")) ?? today();
  try {
    const empresa = await prisma.company.findFirstOrThrow({ select: { reformaAtiva: true, calculadoraUrl: true, calculadoraSnUrl: true } });
    if (!empresa.reformaAtiva) return Response.json(INDISPONIVEL, { status: 503 });
    const urls = urlsCalculadora(empresa, process.env);
    const base = urls.regular || urls.simples;
    if (!base) return Response.json(INDISPONIVEL, { status: 503 });
    const itens = await buscarDadosAbertos(base, tipoValido, q, data);
    return Response.json({ itens }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json(INDISPONIVEL, { status: 503 });
  }
}
