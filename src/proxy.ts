import { NextRequest, NextResponse } from "next/server";
import NextAuth from "next-auth";
import { authConfig } from "./auth.config";
import { hostDesktopPermitido } from "@/lib/servidor-boot";

// Next 16: o antigo middleware agora é o proxy e roda em Node. O `authorized` de auth.config.ts
// faz a guarda de login e de papel antes de a página começar o streaming.
const auth = NextAuth(authConfig).auth as unknown as (
  req: NextRequest,
  ctx: unknown,
) => Promise<Response | undefined>;

// Host do pedido lido por iteração (o endereço dos links nunca vem do cabeçalho Host: R1).
function hostDaRequisicao(req: NextRequest): string | null {
  for (const [nome, valor] of req.headers) if (nome === "host") return valor;
  return null;
}

export async function proxy(req: NextRequest, ctx: unknown) {
  // Modo desktop (PRUMO_DESKTOP=1): o servidor só responde ao host local da própria máquina.
  if (process.env.PRUMO_DESKTOP === "1" && !hostDesktopPermitido(hostDaRequisicao(req)))
    return new NextResponse(null, { status: 403 });
  return auth(req, ctx as never);
}

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
