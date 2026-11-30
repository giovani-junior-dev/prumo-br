// Usuários: convite por e-mail, redefinição de senha por link e proteção do último administrador.
// O token vai só no link; o banco guarda o sha256 (src/lib/tokens.ts).
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { dispararEnvio, enfileirar, montarEmail } from "@/lib/email";
import { MARCADOR_LINK, limparLinksAntigos } from "@/lib/email/link-seguro";
import { conferirSenha, exigirSenhaForte, gerarHash } from "@/lib/hash-senha";
import { hashToken, novoToken, validade, type TipoToken } from "@/lib/tokens";
import type { Role } from "@/lib/permissoes";
import { IP_DESCONHECIDO } from "@/lib/endereco";
import { enderecoDoSistema } from "@/lib/servicos/servidor";
import { emailValido, hashEmail } from "@/lib/email-chave";
import { registrarDentroDoLimite } from "./limite";
import { lim, senha } from "@/lib/limites";

export const senhaNova = senha();
export const papelSchema = z.enum(["ADMIN", "FINANCEIRO", "LEITURA"]);

export class TokenInvalido extends Error {
  constructor() {
    super("Este link é inválido, já foi usado ou expirou. Peça um novo.");
  }
}

/** Usuário sem o hash da senha, para a auditoria. */
export const semSenha = <T extends { passwordHash?: string }>(u: T) => {
  const { passwordHash: _p, ...resto } = u;
  return resto;
};

const ROTA: Record<TipoToken, string> = { INVITE: "convite", RESET: "senha" };

/** Dados do update que derrubam as sessões abertas do usuário (R3): senha, papel ou acesso mudou. */
export const NOVA_SESSAO = { sessionVersion: { increment: 1 } };

/** Cria o UserToken (o banco guarda só o sha256) e devolve a linha e o token bruto, que vai só no link. */
async function criarToken(tx: Tx, kind: TipoToken, dados: { email: string; name: string; role?: string; userId?: string | null; projectId?: string | null }) {
  const { token, hash } = novoToken();
  const t = await tx.userToken.create({ data: { kind, email: dados.email, name: dados.name, role: dados.role ?? "LEITURA", userId: dados.userId ?? null, projectId: dados.projectId ?? null, tokenHash: hash, expiresAt: validade(kind) } });
  return { t, token };
}

/**
 * Convite: token de 7 dias e e-mail na fila (modelo INVITE). Devolve o link para copiar quando não há SMTP.
 * Com `projectId` (spec 10), quem aceitar entra na equipe desse projeto.
 */
export async function convidar(input: { name: string; email: string; role: string }, base: string, projectId: string | null = null): Promise<string> {
  const d = z
    .object({ name: z.string().trim().max(...lim("nome", "Nome")).min(2, "Informe o nome."), email: z.string().trim().toLowerCase().max(...lim("email", "E-mail")).pipe(z.string().max(...lim("email", "E-mail")).email("E-mail inválido.")), role: papelSchema })
    .parse(input);
  if (await prisma.user.findUnique({ where: { email: d.email } })) throw new Error("Já existe um usuário com este e-mail.");
  const link = await prisma.$transaction(async (tx) => {
    if (projectId && !(await tx.project.findUnique({ where: { id: projectId }, select: { id: true } }))) throw new Error("Projeto não encontrado.");
    const { t, token } = await criarToken(tx, "INVITE", { ...d, projectId });
    const link = `${base}/${ROTA.INVITE}/${token}`;
    // O banco recebe só o marcador; o link real aparece uma vez na tela para o admin copiar.
    const msg = await montarEmail("INVITE", { contato: d.name, link: MARCADOR_LINK });
    await enfileirar({ to: d.email, subject: msg.subject, html: msg.html, text: msg.text, relatedType: "UserToken", relatedId: t.id }, tx);
    await registrar(tx, { entity: "User", entityId: d.email, action: "CREATE", after: { name: d.name, email: d.email, role: d.role }, summary: `Convite enviado para ${d.email}` });
    return link;
  });
  void dispararEnvio();
  return link;
}

/** Token válido (não usado, não expirado) do tipo pedido, ou null. */
export async function tokenValido(token: string, kind: TipoToken, tx: Tx = prisma) {
  if (!token) return null;
  const t = await tx.userToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!t || t.kind !== kind || t.usedAt || t.expiresAt.getTime() <= Date.now()) return null;
  return t;
}

/** Marca o token como usado; só um pedido ganha (protege contra duplo clique). Os irmãos do mesmo
 * kind e e-mail também ficam usados: só o último link serve. */
async function usarToken(tx: Tx, token: string, kind: TipoToken) {
  const t = await tokenValido(token, kind, tx);
  if (!t) throw new TokenInvalido();
  const r = await tx.userToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
  if (r.count !== 1) throw new TokenInvalido();
  await tx.userToken.updateMany({ where: { kind: t.kind, email: t.email, usedAt: null, id: { not: t.id } }, data: { usedAt: new Date() } });
  return t;
}

/** Aceita o convite: cria o usuário com o papel do convite e a senha escolhida. */
export async function aceitarConvite(token: string, senha: string) {
  const pw = senhaNova.parse(senha);
  return prisma.$transaction(async (tx) => {
    const t = await usarToken(tx, token, "INVITE");
    if (await tx.user.findUnique({ where: { email: t.email } })) throw new Error("Já existe um usuário com este e-mail. Entre com a sua senha.");
    await exigirSenhaForte(pw, { email: t.email });
    const passwordHash = await gerarHash(pw);
    const u = await tx.user.create({ data: { name: t.name, email: t.email, role: t.role, passwordHash } });
    if (t.projectId) await tx.projectMember.create({ data: { projectId: t.projectId, userId: u.id } });
    await registrar(tx, { entity: "User", entityId: u.id, action: "CREATE", after: semSenha(u), summary: "Convite aceito" });
    return u;
  });
}

export const LIMITE_REDEFINICAO = { porEmail: 5, porIp: 20, janelaMs: 60 * 60_000 };

/**
 * Esqueci a senha. Limites por hora, com o pedido registrado antes da conferência (R4): 20 por IP
 * confiável ("limite-ip") e 5 por e-mail (a resposta continua "ok"). Sem teto geral (revisão F11).
 * Dentro da requisição, só grava o pedido na fila, com o mesmo trabalho exista ou não a conta (revisão
 * F14: nada que dependa da conta roda no ciclo do pedido). Token e e-mail saem da rotina de minuto.
 */
export async function pedirRedefinicao(email: string, ip = IP_DESCONHECIDO): Promise<"ok" | "limite-ip"> {
  // E-mail inválido ou com mais de 254 caracteres: a mesma resposta, sem gravar nada (F16).
  const e = emailValido(email);
  if (!e) return "ok";
  const h = hashEmail(e);
  const { janelaMs, porIp, porEmail } = LIMITE_REDEFINICAO;
  if (ip !== IP_DESCONHECIDO && !(await registrarDentroDoLimite(`reset:ip:${ip}`, janelaMs, porIp))) return "limite-ip";
  if (!(await registrarDentroDoLimite(`reset:email:${h}`, janelaMs, porEmail))) return "ok";
  await prisma.pedidoRedefinicao.create({ data: { emailHash: h } });
  return "ok";
}

/** Pedido da fila com mais de 1 hora sai sem ser atendido (F17: a fila não cresce sem limite). */
const VALIDADE_PEDIDO_MS = 60 * 60_000;

/**
 * Rotina usuarios:redefinicoes (a cada minuto, F14): para cada pedido da fila, cria o token e enfileira
 * o e-mail se a conta existe e está ativa, e apaga o pedido na mesma transação (rodar de novo não
 * repete). Antes, apaga os tokens vencidos, os pedidos com mais de 1 hora e as tentativas de
 * redefinição fora da janela do limite. Sem o endereço dos links
 * (APP_URL em produção, F17), apaga os pedidos sem conta ativa, deixa os outros na fila e termina com
 * erro, que aparece em Configurações → Rotinas. Devolve quantos pedidos atendeu.
 */
export async function processarPedidosRedefinicao(agora = new Date(), base?: string): Promise<number> {
  await prisma.userToken.deleteMany({ where: { expiresAt: { lt: agora } } });
  await prisma.pedidoRedefinicao.deleteMany({ where: { createdAt: { lt: new Date(agora.getTime() - VALIDADE_PEDIDO_MS) } } });
  // Tentativas de redefinição (por e-mail e por IP) ficam só a janela do limite, de qualquer e-mail: um
  // flood de e-mails aleatórios não acumula um dia de linhas, e nada distingue quem tem conta.
  await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: "reset:" }, at: { lt: new Date(agora.getTime() - LIMITE_REDEFINICAO.janelaMs) } } });
  await limparLinksAntigos(); // link de rodadas anteriores nunca fica no banco
  let endereco = base ?? null;
  let semEndereco = "";
  if (!endereco) {
    try {
      endereco = await enderecoDoSistema();
    } catch (e) {
      semEndereco = (e as Error).message;
    }
  }
  const pedidos = await prisma.pedidoRedefinicao.findMany({ where: { createdAt: { lte: agora } }, orderBy: { createdAt: "asc" } });
  // A fila guarda só o hash do e-mail (F16): acha a conta pelo hash dos e-mails das contas ativas.
  const ativas = new Map((await prisma.user.findMany({ where: { active: true } })).map((u) => [hashEmail(u.email), u]));
  let esperando = 0;
  for (const p of pedidos) {
    const u = ativas.get(p.emailHash);
    if (u && !endereco) {
      esperando++;
      continue;
    }
    await prisma.$transaction(async (tx) => {
      if (u && endereco) {
        // O token bruto da criação é descartado: o link real só nasce na hora do envio.
        const { t } = await criarToken(tx, "RESET", { email: u.email, name: u.name, role: u.role, userId: u.id });
        const msg = await montarEmail("RESET", { contato: u.name, link: MARCADOR_LINK });
        await enfileirar({ to: u.email, subject: msg.subject, html: msg.html, text: msg.text, relatedType: "UserToken", relatedId: t.id }, tx);
      }
      await tx.pedidoRedefinicao.delete({ where: { id: p.id } });
    });
  }
  if (esperando) throw new Error(`${semEndereco} ${esperando} pedido(s) de redefinição de senha esperando na fila (saem depois de 1 hora).`);
  return pedidos.length;
}

export const rotinaPedidosRedefinicao = {
  chave: "usuarios:redefinicoes",
  titulo: "Enviar os links de redefinição de senha pedidos",
  async rodar(agora: Date) {
    return `${await processarPedidosRedefinicao(agora)} pedido(s) processado(s).`;
  },
};

/**
 * Link de redefinição para quem perdeu a senha e não recebe e-mail (CLI usuario:redefinir): cria o
 * token RESET (mesmo token e rota de /senha/[token], que vence como o da tela) e devolve o link.
 */
export async function criarLinkRedefinicao(email: string): Promise<string> {
  const u = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!u || !u.active) throw new Error("Usuário ativo não encontrado.");
  return prisma.$transaction(async (tx) => {
    const { t, token } = await criarToken(tx, "RESET", { email: u.email, name: u.name, role: u.role, userId: u.id });
    const link = `${await enderecoDoSistema()}/senha/${token}`;
    await registrar(tx, { entity: "User", entityId: u.id, action: "UPDATE", summary: "Link de redefinição de senha gerado pela CLI" });
    return link;
  });
}

/** Troca a senha pelo link de redefinição. */
export async function redefinirSenha(token: string, senha: string) {  const pw = senhaNova.parse(senha);
  await prisma.$transaction(async (tx) => {
    const t = await usarToken(tx, token, "RESET");
    const u = t.userId ? await tx.user.findUnique({ where: { id: t.userId } }) : null;
    if (!u || !u.active) throw new TokenInvalido();
    await exigirSenhaForte(pw, { email: u.email });
    const passwordHash = await gerarHash(pw);
    await tx.user.update({ where: { id: u.id }, data: { passwordHash, ...NOVA_SESSAO } });
    await registrar(tx, { entity: "User", entityId: u.id, action: "UPDATE", summary: "Senha redefinida pelo link" });
  });
}

/** Meu perfil: encerra a sessão deste usuário em todos os aparelhos (todas as sessões caem). */
export async function sairDeTodosOsAparelhos(userId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: NOVA_SESSAO });
    await registrar(tx, { entity: "User", entityId: userId, action: "UPDATE", summary: "Saiu de todos os aparelhos" });
  });
}

/**
 * Recusa a mudança quando ela tira o último administrador ativo (rebaixar ou desativar).
 * `depois` é o estado do usuário alvo depois da mudança.
 */
export async function exigirOutroAdmin(tx: Tx, alvo: { id: string; role: string; active: boolean }, depois: { role: Role | string; active: boolean }) {
  const eraAdminAtivo = alvo.role === "ADMIN" && alvo.active;
  const continuaAdminAtivo = depois.role === "ADMIN" && depois.active;
  if (!eraAdminAtivo || continuaAdminAtivo) return;
  const outros = await tx.user.count({ where: { role: "ADMIN", active: true, id: { not: alvo.id } } });
  if (outros === 0) throw new Error("É preciso ter pelo menos um administrador ativo.");
}

/** Meu perfil: nome e e-mail (único) do próprio usuário. Trocar o e-mail, que é o login, pede a senha atual (R7). */
export async function salvarPerfil(userId: string, input: { name: string; email: string; atual?: string }) {
  const d = z.object({ name: z.string().trim().max(...lim("nome", "Nome")).min(2, "Informe o nome."), email: z.string().trim().toLowerCase().max(...lim("email", "E-mail")).pipe(z.string().max(...lim("email", "E-mail")).email("E-mail inválido.")) }).parse(input);
  const dono = await prisma.user.findUnique({ where: { email: d.email } });
  if (dono && dono.id !== userId) throw new Error("Já existe um usuário com este e-mail.");
  const atual = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (d.email !== atual.email && !(input.atual && (await conferirSenha(input.atual, atual.passwordHash)))) throw new Error("Para trocar o e-mail, informe a senha atual correta.");
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const after = await tx.user.update({ where: { id: userId }, data: d });
    await registrar(tx, { entity: "User", entityId: userId, action: "UPDATE", before: semSenha(before), after: semSenha(after) });
  });
}

/** Troca a própria senha, conferindo a atual. As sessões abertas caem, inclusive a de quem trocou. */
export async function trocarSenha(userId: string, atual: string, nova: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!atual || !(await conferirSenha(atual, u.passwordHash))) throw new Error("A senha atual não confere.");
  const pw = senhaNova.parse(nova);
  await exigirSenhaForte(pw, { email: u.email });
  const passwordHash = await gerarHash(pw);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, ...NOVA_SESSAO } });
    await registrar(tx, { entity: "User", entityId: userId, action: "UPDATE", summary: "Senha trocada pelo próprio usuário" });
  });
}
