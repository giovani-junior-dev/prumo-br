// Conferência da chave e migração na subida (spec seguranca-dados): o banco antigo sobe e os campos
// de CAMPOS_CIFRADOS passam a ficar cifrados; idempotente, roda a cada subida.
import { prisma, prismaBase } from "@/lib/db";
import { CAMPOS_CIFRADOS, cifrado, decifrar, mascarar } from "@/lib/cofre";

/** Acha um valor cifrado no banco e tenta decifrar; ChaveErrada encerra a subida (instrumentation). */
export async function conferirChave(): Promise<void> {
  for (const [modelo, campos] of Object.entries(CAMPOS_CIFRADOS)) {
    const client = (prismaBase as unknown as Record<string, { findMany: (o: { take: number }) => Promise<Record<string, unknown>[]> }>)[modelo];
    const linhas = await client.findMany({ take: 200 });
    for (const linha of linhas) {
      for (const campo of campos) {
        const v = linha[campo];
        if (typeof v === "string" && cifrado(v)) {
          decifrar(v); // ChaveErrada sobe: a subida para com a mensagem
          return;
        }
      }
    }
  }
}

/** Mascara before/after de um AuditLog nos campos cifrados do entity. */
function mascararSnapshot(entity: string, bruto: string | null): string | null {
  if (!bruto) return bruto;
  const campos = (CAMPOS_CIFRADOS as Record<string, readonly string[]>)[entity];
  if (!campos) return bruto;
  try {
    const obj = JSON.parse(bruto) as Record<string, unknown>;
    let mudou = false;
    for (const campo of campos) {
      const v = obj[campo];
      if (typeof v === "string" && v !== "" && !v.startsWith("••••")) {
        obj[campo] = mascarar(cifrado(v) ? decifrar(v) : v);
        mudou = true;
      }
    }
    return mudou ? JSON.stringify(obj) : bruto;
  } catch {
    return bruto;
  }
}

/**
 * Cifra todo valor de CAMPOS_CIFRADOS que não está vazio nem cifrado (pelo prisma estendido, que
 * preenche documentHash/tokenHash), preenche os hashes que faltam e mascara a auditoria antiga.
 */
export async function migrarCifragem(): Promise<{ campos: number; auditoria: number }> {
  let campos = 0;
  for (const [modelo, camposModelo] of Object.entries(CAMPOS_CIFRADOS)) {
    // A leitura é pelo prismaBase (bruto): o estendido decifra na leitura e um valor já cifrado
    // voltaria em claro, sendo recifrado a cada subida.
    const bruto = (prismaBase as unknown as Record<string, { findMany: (o: object) => Promise<Record<string, unknown>[]> }>)[modelo];
    const estendido = (prisma as unknown as Record<string, { update: (o: object) => Promise<unknown> }>)[modelo];
    const linhas = await bruto.findMany({ take: 100000 });
    for (const linha of linhas) {
      const dados: Record<string, unknown> = {};
      for (const campo of camposModelo) {
        const v = linha[campo];
        if (typeof v === "string" && v !== "" && !cifrado(v)) dados[campo] = v;
      }
      if (modelo === "Contact" && !linha.documentHash && typeof linha.document === "string" && linha.document) {
        // documentHash vazio com document cifrado: a escrita estendida recria o hash a partir do valor em claro
        if (cifrado(linha.document) && Object.keys(dados).length === 0) dados.document = decifrar(linha.document);
      }
      if (modelo === "DocumentShare" && !linha.tokenHash && typeof linha.token === "string" && linha.token) {
        if (cifrado(linha.token) && Object.keys(dados).length === 0) dados.token = decifrar(linha.token);
      }
      if (Object.keys(dados).length) {
        await estendido.update({ where: { id: linha.id as string }, data: dados });
        campos += Object.keys(dados).length;
      }
    }
  }
  let auditoria = 0;
  const entidades = Object.keys(CAMPOS_CIFRADOS);
  const logs = await prismaBase.auditLog.findMany({ where: { entity: { in: entidades } }, take: 100000 });
  for (const log of logs) {
    const before = mascararSnapshot(log.entity, log.before);
    const after = mascararSnapshot(log.entity, log.after);
    if (before !== log.before || after !== log.after) {
      await prismaBase.auditLog.update({ where: { id: log.id }, data: { before, after } });
      auditoria++;
    }
  }
  if (campos + auditoria > 0) console.log(`Prumo: dados cifrados: ${campos} campo(s), ${auditoria} registro(s) de auditoria.`);
  return { campos, auditoria };
}
