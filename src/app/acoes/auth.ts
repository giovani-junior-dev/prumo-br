"use server";
import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import { friendlyError, type ActionState } from "@/lib/acao";
import { conferirLimites } from "@/lib/limites";
import { avisoDeLogin } from "@/lib/servicos/login";
import { ipDaRequisicao } from "@/lib/endereco";
import { cookies } from "next/headers";
import { COOKIE_DISPOSITIVO } from "@/lib/dispositivo";

export async function entrar(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd); // spec 14 (R39): antes do bcrypt e do limite de tentativas
  } catch (e) {
    return friendlyError(e);
  }
  try {
    await signIn("credentials", {
      email: String(fd.get("email") ?? "").trim().toLowerCase(),
      password: String(fd.get("password") ?? ""),
      redirectTo: String(fd.get("next") || "/"),
    });
    return undefined;
  } catch (e) {
    if (e instanceof AuthError) {
      if ("code" in e && e.code === "ocupado") return { error: "Muitos acessos ao mesmo tempo. Tente de novo em instantes." };
      const aviso = await avisoDeLogin(String(fd.get("email") ?? ""), await ipDaRequisicao(), new Date(), (await cookies()).get(COOKIE_DISPOSITIVO)?.value);
      if (aviso) return { error: aviso };
      return { error: "E-mail ou senha inválidos." };
    }
    throw e;
  }
}

export async function sair() {
  await signOut({ redirectTo: "/login" });
}
