// Link seguro (spec seguranca-acesso): o link de convite e de redefinição nunca fica gravado no banco.
// A mensagem sai da fila com o marcador [[LINK_SEGURO]] e o link real só existe na memória, na hora
// do envio (enviarPendentes). Não importa @/lib/servicos/usuarios: o ciclo seria usuarios → email →
// link-seguro; usa só novoToken/validade de @/lib/tokens e enderecoDoSistema (com o enderecoBase
// como último recurso, para o erro de produção sem endereço subir como está).
import { prisma } from "@/lib/db";
import { enderecoBase } from "@/lib/endereco";
import { enderecoDoSistema } from "@/lib/servicos/servidor";
import { hashToken, novoToken, type TipoToken } from "@/lib/tokens";

/** Marcador gravado no lugar do link, trocado só no objeto enviado. */
export const MARCADOR_LINK = "[[LINK_SEGURO]]";

const ROTA: Record<TipoToken, string> = { INVITE: "convite", RESET: "senha" };

const ERRO_LINK_VENCIDO = "O link deste e-mail venceu ou já foi usado. Gere um novo convite ou peça nova redefinição.";

/**
 * Emite o link real na hora do envio: cria um UserToken NOVO com os mesmos kind/email/name/role/
 * userId/projectId/expiresAt e token novo. Se o token original não existe, está usado ou vencido,
 * lança (a mensagem vira FAILED sem nova tentativa).
 */
export async function emitirLinkSeguro(userTokenId: string): Promise<string> {
  const t = await prisma.userToken.findUnique({ where: { id: userTokenId } });
  if (!t || t.usedAt || t.expiresAt.getTime() <= Date.now()) throw new Error(ERRO_LINK_VENCIDO);
  const { token } = novoToken();
  await prisma.userToken.create({
    data: {
      kind: t.kind,
      email: t.email,
      name: t.name,
      role: t.role,
      userId: t.userId,
      projectId: t.projectId,
      tokenHash: hashToken(token),
      expiresAt: t.expiresAt,
    },
  });
  let base: string;
  try {
    base = await enderecoDoSistema();
  } catch {
    // Sem o endereço confirmado (e sem APP_URL em produção), o mesmo erro de sempre sobe.
    base = enderecoBase();
  }
  return `${base}/${ROTA[t.kind as TipoToken] ?? "convite"}/${token}`;
}

/** /convite/<token> e /senha/<token> (com ou sem o endereço do site) viram "(link oculto)". */
const LINK_EM_TEXTO = /(?:https?:\/\/[^\s"'<>]*)?\/(?:convite|senha)\/[A-Za-z0-9_-]{20,}/g;

/** Esconde links de convite/redefinição: para a caixa de saída e para limpar o que já foi enviado. */
export function ocultarLink(texto: string): string {
  return texto.replaceAll(MARCADOR_LINK, "(link oculto)").replace(LINK_EM_TEXTO, "(link oculto)");
}

/**
 * Limpa o legado: nas EmailMessage SENT relacionadas a UserToken, troca URLs de convite e redefinição
 * por "(link oculto)" em html e text. Devolve quantas mensagens mudaram.
 */
export async function limparLinksAntigos(): Promise<number> {
  const mensagens = await prisma.emailMessage.findMany({ where: { status: "SENT", relatedType: "UserToken" }, select: { id: true, html: true, text: true } });
  let mudou = 0;
  for (const m of mensagens) {
    const html = ocultarLink(m.html);
    const text = ocultarLink(m.text);
    if (html === m.html && text === m.text) continue;
    await prisma.emailMessage.update({ where: { id: m.id }, data: { html, text } });
    mudou++;
  }
  return mudou;
}
