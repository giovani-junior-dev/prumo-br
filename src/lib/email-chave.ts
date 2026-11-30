// E-mail como chave de limite e de fila (spec 14, F16): validado (até 254 caracteres) antes de qualquer
// gravação e guardado como sha256 do e-mail normalizado, com tamanho fixo.
import { createHash } from "node:crypto";
import { z } from "zod";
import { lim } from "@/lib/limites";

const esquema = z.string().trim().toLowerCase().max(...lim("email", "E-mail")).email(); // 254, RFC 5321

/** E-mail normalizado (minúsculas, sem espaços nas pontas) quando é válido e tem até 254 caracteres; senão null. */
export function emailValido(bruto: unknown): string | null {
  const r = esquema.safeParse(bruto);
  return r.success ? r.data : null;
}

/** sha256 (base64url, 43 caracteres) do e-mail normalizado. */
export const hashEmail = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("base64url");
