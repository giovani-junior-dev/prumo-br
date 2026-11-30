import type { NextAuthConfig } from "next-auth";
import { destinoPorPapel } from "@/lib/rotas-protegidas";
import { conferirSessao } from "@/lib/sessao";

// Sem login: aceitar convite, redefinir senha (link por e-mail), a API autenticada por token e a
// página pública do documento (spec 05, /p/<token>, com o PDF em /p/<token>/pdf).
const ROTAS_PUBLICAS = ["/convite/", "/senha/", "/api/v1/", "/p/", "/instalar", "/api/webhooks/"];

export function rotaPublica(pathname: string): boolean {
  return ROTAS_PUBLICAS.some((p) => pathname.startsWith(p));
}

/**
 * Recusa subir em produção com AUTH_SECRET ausente, com menos de 32 caracteres ou com o valor público
 * do .env.example (atual ou antigo, todos começam com "troque-"): com ele, qualquer um forja a sessão
 * (spec 14, R2). Fora de produção e durante o `next build`, não confere.
 */
export function conferirSegredo(env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV !== "production" || env.NEXT_PHASE === "phase-production-build") return;
  const s = env.AUTH_SECRET ?? "";
  const distintos = new Set(s).size;
  if (s.length < 32 || distintos < 12 || s.startsWith("troque-"))
    throw new Error("AUTH_SECRET ausente, curto ou igual ao do .env.example. Gere um com `npx auth secret` ou `openssl rand -base64 32` e coloque no .env.");
}
conferirSegredo();

// Configuração comum do Auth.js e do proxy (src/proxy.ts, que no Next 16 roda em Node).
export const authConfig = {
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  trustHost: true,
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
      const logged = !!auth?.user;
      if (rotaPublica(request.nextUrl.pathname)) return true;
      const onLogin = request.nextUrl.pathname.startsWith("/login");
      if (onLogin) return logged ? Response.redirect(new URL("/", request.nextUrl)) : true;
      if (!logged) return false;
      // Papel conferido aqui, antes do streaming da página (spec 03); as páginas conferem de novo.
      const destino = destinoPorPapel(request.nextUrl.pathname, (auth.user as { role?: string }).role);
      return destino ? Response.redirect(new URL(destino, request.nextUrl), 307) : true;
    },
    // No login e em cada uso da sessão: confere no banco e traz o papel atual (spec 14, R3).
    jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.sv = (user as { sv?: number }).sv;
      }
      return conferirSessao(token);
    },
    session({ session, token }) {
      if (session.user) {
        (session.user as { id?: string }).id = token.uid as string;
        (session.user as { role?: string }).role = token.role as string;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
