// API REST mínima (spec 03, S15), autenticada por token (Authorization: Bearer).
// GET /api/v1/{contatos|faturas|contas-a-pagar|pagamentos|plano-de-contas}?pagina=1&tamanho=50
// POST /api/v1/contatos e /api/v1/faturas (rascunho), só com token de escopo WRITE.
import { z, ZodError } from "zod";
import { prisma } from "@/lib/db";
import { autenticarApi } from "@/lib/api-token";
import { comUsuario } from "@/lib/contexto";
import { registrar } from "@/lib/auditoria";
import { parseDate } from "@/lib/contabil/datas";
import { contactSchema } from "@/lib/validacao/contato";
import { lineSchema, MAIS_LINHAS, saveDocument } from "@/lib/servicos/documentos";
import { LIMITES, lerCorpoComTeto, lim } from "@/lib/limites";

type Ctx = { params: Promise<{ recurso: string }> };

const DOCUMENTO = { id: true, type: true, number: true, status: true, contactId: true, issueDate: true, dueDate: true, reference: true, currency: true, exchangeRate: true, subtotal: true, taxTotal: true, total: true, amountPaid: true, amountDue: true } as const;

/** Leitura paginada de cada recurso. */
const LEITURA: Record<string, (skip: number, take: number) => Promise<[unknown[], number]>> = {
  contatos: (skip, take) =>
    Promise.all([
      prisma.contact.findMany({ skip, take, orderBy: { name: "asc" }, select: { id: true, name: true, document: true, email: true, phone: true, isCustomer: true, isSupplier: true, archived: true, paymentTerms: true } }),
      prisma.contact.count(),
    ]),
  faturas: (skip, take) =>
    Promise.all([prisma.document.findMany({ where: { type: "INVOICE" }, skip, take, orderBy: { issueDate: "desc" }, select: DOCUMENTO }), prisma.document.count({ where: { type: "INVOICE" } })]),
  "contas-a-pagar": (skip, take) =>
    Promise.all([prisma.document.findMany({ where: { type: "BILL" }, skip, take, orderBy: { issueDate: "desc" }, select: DOCUMENTO }), prisma.document.count({ where: { type: "BILL" } })]),
  pagamentos: (skip, take) =>
    Promise.all([
      prisma.payment.findMany({ skip, take, orderBy: { date: "desc" }, select: { id: true, documentId: true, bankAccountId: true, date: true, amount: true, reference: true } }),
      prisma.payment.count(),
    ]),
  "plano-de-contas": (skip, take) =>
    Promise.all([
      prisma.account.findMany({ skip, take, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true, systemKey: true, archived: true } }),
      prisma.account.count(),
    ]),
};

const json = (dados: unknown, status = 200) => Response.json(dados, { status });

/**
 * Paginação inteira com teto (spec seguranca-dados 8): só dígitos contam; página de 1 a 100000 e
 * tamanho de 1 a 200. Valor inválido, decimal, exponencial, zero ou negativo cai no padrão.
 */
function inteiro(v: string | null, padrao: number, teto: number): number {
  if (!v || !/^\d+$/.test(v)) return padrao;
  const n = Number(v);
  return n >= 1 ? Math.min(n, teto) : padrao;
}

export async function GET(req: Request, { params }: Ctx) {
  const t = await autenticarApi(req, "READ");
  if (t instanceof Response) return t;
  const ler = LEITURA[(await params).recurso];
  if (!ler) return json({ erro: "Recurso desconhecido." }, 404);
  const q = new URL(req.url).searchParams;
  const pagina = inteiro(q.get("pagina"), 1, 100000);
  const tamanho = inteiro(q.get("tamanho"), 50, 200);
  const [dados, total] = await ler((pagina - 1) * tamanho, tamanho);
  return json({ dados, pagina, tamanho, total });
}

const contatoApi = contactSchema.extend({
  email: contactSchema.shape.email.default(""),
  document: z.string().max(...lim("documento", "CPF/CNPJ")).default(""),
  phone: z.string().max(...lim("telefone", "Telefone")).default(""),
  isCustomer: z.boolean().default(true),
  isSupplier: z.boolean().default(false),
  paymentTerms: z.number().int().min(0).max(365).nullable().default(null),
});

const faturaApi = z.object({
  contactId: z.string().max(...lim("id", "Contato")).min(1, "Informe o contato (contactId)."),
  issueDate: z.string().max(...lim("codigo", "Data de emissão")),
  dueDate: z.string().max(...lim("codigo", "Vencimento")).nullable().default(null),
  reference: z.string().max(...lim("referencia", "Referência")).default(""),
  taxMode: z.enum(["EXCLUSIVE", "INCLUSIVE", "NONE"]).default("EXCLUSIVE"),
  currency: z.string().max(...lim("codigo", "Moeda")).default("BRL"),
  lines: z.array(lineSchema).max(LIMITES.linhasDocumento, MAIS_LINHAS).default([]), // spec 14: a linha validada como no editor
});

export async function POST(req: Request, { params }: Ctx) {
  const t = await autenticarApi(req, "WRITE");
  if (t instanceof Response) return t;
  const recurso = (await params).recurso;
  if (!LEITURA[recurso]) return json({ erro: "Recurso desconhecido." }, 404);
  if (recurso !== "contatos" && recurso !== "faturas") return json({ erro: "Este recurso é só de leitura." }, 405);
  // Spec 14 (F8): Content-Length acima do teto é recusado sem ler; sem o cabeçalho, a leitura para no teto
  const texto = await lerCorpoComTeto(req, LIMITES.corpoApi);
  if (texto === null) return json({ erro: `Corpo da requisição: no máximo ${LIMITES.corpoApi} bytes.` }, 413);
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return json({ erro: "Corpo JSON inválido." }, 400);
  }
  // Quem grava pela API aparece na auditoria como "API: <nome do token>", com papel de financeiro.
  const usuario = { id: t.id, name: `API: ${t.name}`, role: "FINANCEIRO" as const };
  try {
    return await comUsuario(usuario, async () => {
      if (recurso === "contatos") {
        const data = contatoApi.parse(corpo);
        const c = await prisma.$transaction(async (tx) => {
          const c = await tx.contact.create({ data });
          await registrar(tx, { entity: "Contact", entityId: c.id, action: "CREATE", after: c });
          return c;
        });
        return json(c, 201);
      }
      const f = faturaApi.parse(corpo);
      const issueDate = parseDate(f.issueDate);
      if (!issueDate) return json({ erro: "Data de emissão inválida (aaaa-mm-dd)." }, 400);
      const id = await saveDocument({ ...f, type: "INVOICE", issueDate, dueDate: parseDate(f.dueDate), lines: f.lines }, "draft", usuario.name);
      return json(await prisma.document.findUniqueOrThrow({ where: { id }, select: DOCUMENTO }), 201);
    });
  } catch (e) {
    if (e instanceof ZodError) return json({ erro: e.issues.map((i) => i.message).join(" · ") }, 400);
    if (e instanceof Error && /Foreign key|Record to update not found|não encontrad/i.test(e.message)) return json({ erro: "Contato ou conta inexistente." }, 400);
    throw e;
  }
}
