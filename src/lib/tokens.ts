// Tokens de uso único (convite, redefinição de senha, API): 32 bytes aleatórios em base64url.
// O banco guarda só o sha256 do token; o token em si aparece uma vez (no link ou na tela).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type TipoToken = "INVITE" | "RESET";

const VALIDADE_MS: Record<TipoToken, number> = {
  INVITE: 7 * 24 * 60 * 60_000,
  RESET: 60 * 60_000,
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function novoToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** Compara o hash do token com o guardado em tempo constante. */
export function confere(token: string, hash: string): boolean {
  if (!token || !/^[0-9a-f]{64}$/.test(hash)) return false;
  return timingSafeEqual(Buffer.from(hashToken(token), "hex"), Buffer.from(hash, "hex"));
}

/** Expiração do token: convite em 7 dias, redefinição em 1 hora. */
export function validade(tipo: TipoToken, agora: Date = new Date()): Date {
  return new Date(agora.getTime() + VALIDADE_MS[tipo]);
}
