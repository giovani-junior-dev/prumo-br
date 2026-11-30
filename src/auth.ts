import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { cookies } from "next/headers";
import { autenticar } from "@/lib/servicos/login";
import { SenhaOcupada } from "@/lib/hash-senha";
import { ipDe, IP_DESCONHECIDO } from "@/lib/endereco";
import { COOKIE_DISPOSITIVO, cookieDe, VALIDADE_DISPOSITIVO_MS } from "@/lib/dispositivo";
import { lim } from "@/lib/limites";

// Servidor ocupado (semáforo do login): o cliente recebe a mensagem de "ocupado", não a de senha errada.
class LoginOcupado extends CredentialsSignin {
  code = "ocupado";
}

// E-mail até 254 (F16, também no serviço) e senha até 256 no login (frente F: senha gravada antes do teto de 72 bytes).
const schema = z.object({ email: z.string().max(...lim("email", "E-mail")).email(), password: z.string().max(...lim("senhaLogin", "Senha")).min(1) });

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: { label: "E-mail" }, password: { label: "Senha", type: "password" } },
      // Limites de autenticar (vaga por conta, aparelho, IP): valem também para POST direto no /api/auth.
      async authorize(raw, request) {
        const parsed = schema.safeParse(raw);
        if (!parsed.success) return null;
        const h = request?.headers;
        let r;
        try {
          r = await autenticar(parsed.data.email, parsed.data.password, h ? ipDe(h) : IP_DESCONHECIDO, new Date(), cookieDe(h?.get("cookie")));
        } catch (e) {
          if (e instanceof SenhaOcupada) throw new LoginOcupado();
          throw e;
        }
        if (!r) return null;
        const { dispositivo, ...usuario } = r;
        // Cookie de dispositivo (spec 14, F9): este navegador passa a ser aparelho conhecido do e-mail.
        // Secure quando o endereço do sistema é https (o configurado, como nos links, R1, ou o da requisição).
        const https = /^https:/.test(process.env.APP_URL || process.env.AUTH_URL || request?.url || "");
        (await cookies()).set(COOKIE_DISPOSITIVO, dispositivo, { httpOnly: true, sameSite: "lax", secure: !!https, path: "/", maxAge: VALIDADE_DISPOSITIVO_MS / 1000 });
        return usuario;
      },
    }),
  ],
});
