// Logo da empresa: o anexo mais recente com ownerType COMPANY (spec 03). O PDF da fatura, o
// cabeçalho do painel e os temas de documento (spec 05) leem daqui.
import { prisma } from "@/lib/db";
import { lerAnexo } from "@/lib/anexos";

export const DONO_LOGO = { ownerType: "COMPANY", ownerId: "empresa" } as const;

/** Id e tipo do logo atual, sem ler o arquivo (para o <img> do cabeçalho). */
export function logoAtual() {
  return prisma.attachment.findFirst({ where: { ownerType: DONO_LOGO.ownerType }, orderBy: { createdAt: "desc" }, select: { id: true, mime: true } });
}

/** Logo atual com os bytes, ou null quando não há. */
export async function lerLogo(): Promise<{ id: string; mime: string; bytes: Uint8Array } | null> {
  const a = await logoAtual();
  if (!a) return null;
  const r = await lerAnexo(a.id).catch(() => null);
  return r ? { id: a.id, mime: a.mime, bytes: new Uint8Array(r.bytes) } : null;
}
