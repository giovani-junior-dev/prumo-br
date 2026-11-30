"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { signOut } from "@/auth";
import { acao, friendlyError, type ActionState } from "@/lib/acao";
import { ipDaRequisicao } from "@/lib/endereco";
import { enderecoDoSistema, estadoEndereco } from "@/lib/servicos/servidor";
import { envioAtivo } from "@/lib/email";
import * as usuarios from "@/lib/servicos/usuarios";
import { conferirLimites } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// T4 (spec configuracao-servidor): o endereço do sistema não foi confirmado; os links podem não abrir de fora.
const AVISO_ENDERECO = "O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor.";

/** Senha do formulário; a confirmação, quando vem, precisa ser igual. */
function senhaDoForm(fd: FormData): string {
  const pw = String(fd.get("password") ?? "");
  if (fd.has("confirm") && String(fd.get("confirm")) !== pw) throw new Error("As senhas não conferem.");
  return pw;
}

/** Admin convida: o e-mail vai para a fila; sem SMTP, a tela mostra o link para copiar. */
export const convidarUsuario = acao("ADMIN", async (fd) => {
  const [link, ligado, endereco] = await Promise.all([
    usuarios.convidar({ name: s(fd, "name"), email: s(fd, "email"), role: s(fd, "role") }, await enderecoDoSistema()),
    envioAtivo(),
    estadoEndereco(),
  ]);
  revalidatePath("/configuracoes/usuarios");
  let ok = ligado
    ? "Convite na caixa de saída: sai por e-mail em instantes. O link vale 7 dias."
    : "Convite criado. O envio de e-mail está desligado: copie o link e mande para a pessoa. Ele vale 7 dias.";
  if (endereco.aviso) ok += ` ${AVISO_ENDERECO}`;
  return { ok, link };
});

// As ações abaixo rodam sem login (o link do e-mail é a credencial).

export async function aceitarConvite(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd);
    await usuarios.aceitarConvite(s(fd, "token"), senhaDoForm(fd));
  } catch (e) {
    return friendlyError(e);
  }
  redirect("/login?aviso=conta-criada");
}

/** A resposta é a mesma exista ou não o e-mail, para não revelar quem tem conta. */
export async function esqueciSenha(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd); // spec 14 (R39): fora do try abaixo, que esconde o erro para não revelar quem tem conta
  } catch (e) {
    return friendlyError(e);
  }
  try {
    const r = await usuarios.pedirRedefinicao(s(fd, "email"), await ipDaRequisicao());
    if (r === "limite-ip") return { error: "Muitos pedidos deste endereço. Tente de novo em uma hora." };
  } catch (e) {
    console.error("Falha ao pedir redefinição de senha.", e);
  }
  return { ok: "Se o e-mail estiver cadastrado, em até 1 minuto você vai receber um link para criar uma nova senha. O link vale 1 hora." };
}

export async function redefinirSenha(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd);
    await usuarios.redefinirSenha(s(fd, "token"), senhaDoForm(fd));
  } catch (e) {
    return friendlyError(e);
  }
  redirect("/login?aviso=senha-redefinida");
}

// ---------- Meu perfil (qualquer papel, só os próprios dados) ----------

export const salvarPerfil = acao("TODOS", async (fd, u) => {
  await usuarios.salvarPerfil(u.id, { name: s(fd, "name"), email: s(fd, "email"), atual: String(fd.get("current") ?? "") });
  revalidatePath("/", "layout");
  return { ok: "Perfil salvo." };
});

/** Trocar a senha derruba as sessões (R3), inclusive esta: a tela vai para o login. */
export const trocarSenha = acao("TODOS", async (fd, u) => {
  await usuarios.trocarSenha(u.id, String(fd.get("current") ?? ""), senhaDoForm(fd));
  redirect("/login?aviso=senha-trocada");
});

/** Meu perfil: encerra a sessão em todos os aparelhos e sai, com o aviso na tela de login. */
export const sairDeTodosOsAparelhos = acao("TODOS", async (_fd, u) => {
  await usuarios.sairDeTodosOsAparelhos(u.id);
  revalidatePath("/", "layout");
  await signOut({ redirectTo: "/login?aviso=sessoes-encerradas" });
});
