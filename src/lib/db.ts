import { PrismaClient, Prisma } from "@prisma/client";
import { hashToken } from "@/lib/tokens";
import { CAMPOS_CIFRADOS, cifrado, cifrar, decifrar, indiceCego } from "@/lib/cofre";

const g = globalThis as unknown as { prisma?: PrismaClient; prismaBase?: PrismaClient };

/** Cliente puro: lê e grava o cifrado como está (backup, restauração, migração, conferência). */
export const prismaBase: PrismaClient = g.prismaBase ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") g.prismaBase = prismaBase;

const MODELOS = new Set(Object.keys(CAMPOS_CIFRADOS));
const CHAVES_CIFRADAS: Set<string> = new Set(Object.values(CAMPOS_CIFRADOS).flat());

/** Cifra os campos de CAMPOS_CIFRADOS presentes em data (create/update/upsert) e recria os hashes. */
function cifrarData(modelo: string, data: unknown): unknown {
  const campos = CAMPOS_CIFRADOS[modelo as keyof typeof CAMPOS_CIFRADOS];
  if (!campos || typeof data !== "object" || data === null) return data;
  const d = data as Record<string, unknown>;
  const copia: Record<string, unknown> = { ...d };
  // Os hashes derivam do valor em claro, capturado antes de cifrar.
  const documentEmClaro = typeof copia.document === "string" ? copia.document : undefined;
  const tokenEmClaro = typeof copia.token === "string" ? copia.token : undefined;
  let cifrou = false;
  for (const campo of campos as readonly string[]) {
    const v = copia[campo];
    // B4: toda string não vazia é cifrada, mesmo começando com v1: (nada grava pelo prisma estendido
    // um valor já cifrado: backup e migração usam prismaBase).
    if (typeof v === "string" && v !== "") {
      copia[campo] = cifrar(v);
      cifrou = true;
    } else if (campo === "document" || campo === "token") {
      cifrou = true; // escrito igual (mesmo vazio): hash precisa acompanhar
    }
  }
  if (cifrou) {
    if (modelo === "Contact" && documentEmClaro !== undefined) copia.documentHash = indiceCego(documentEmClaro);
    if (modelo === "DocumentShare" && tokenEmClaro !== undefined) copia.tokenHash = hashToken(tokenEmClaro);
  }
  return copia;
}

const OPERACOES_DE_ESCRITA = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "upsert"]);

/** Percorre o resultado (include/select aninhados) e decifra toda string em campo cifrado. */
function decifrarResultado(valor: unknown): void {
  if (Array.isArray(valor)) {
    for (const v of valor) decifrarResultado(v);
    return;
  }
  if (typeof valor !== "object" || valor === null || valor instanceof Date || valor instanceof Buffer) return;
  const obj = valor as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && CHAVES_CIFRADAS.has(k) && cifrado(v)) obj[k] = decifrar(v);
    else if (typeof v === "object" && v !== null) decifrarResultado(v);
  }
}

const cifragem = Prisma.defineExtension({
  name: "cifragem",
  query: {
    $allModels: {
      $allOperations({ model, operation, args, query }) {
        const m = model ?? "";
        const a = (args ?? {}) as Record<string, unknown>;
        if (MODELOS.has(m) && OPERACOES_DE_ESCRITA.has(operation)) {
          if (operation === "upsert") {
            a.create = cifrarData(m, a.create);
            a.update = cifrarData(m, a.update);
          } else if ("data" in a) {
            a.data = Array.isArray(a.data) ? a.data.map((d) => cifrarData(m, d)) : cifrarData(m, a.data);
          } else if ("create" in a) {
            a.create = Array.isArray(a.create) ? a.create.map((d) => cifrarData(m, d)) : cifrarData(m, a.create);
          }
        }
        return (query(args) as Promise<unknown>).then((r) => {
          decifrarResultado(r);
          return r;
        });
      },
    },
  },
});

/** O cliente usado pelo resto do código: cifra na escrita e decifra na leitura. Tipado como antes. */
export const prisma = (g.prisma ?? prismaBase.$extends(cifragem)) as unknown as PrismaClient;
if (process.env.NODE_ENV !== "production") g.prisma = prisma;

export type Tx = Prisma.TransactionClient;

/**
 * SQLite em WAL (spec 14, F18): leitura não espera a escrita (a rotina de minuto, por exemplo) e a
 * escrita não bloqueia quem lê. O modo fica gravado no arquivo do banco. Devolve o modo ativo, ou null
 * fora do SQLite (PostgreSQL).
 */
export async function ativarWal(): Promise<string | null> {
  if (!(process.env.DATABASE_URL ?? "").startsWith("file:")) return null;
  const [r] = await prismaBase.$queryRawUnsafe<{ journal_mode: string }[]>("PRAGMA journal_mode=WAL");
  return r?.journal_mode ?? null;
}
