// Cookie de dispositivo (spec 14, F9; OWASP "Slow Down Online Guessing with Device Cookies"). Depois de
// um login certo, o navegador recebe um cookie assinado (HMAC com o AUTH_SECRET) com o e-mail, um nonce
// e a validade de 90 dias. Quem volta com ele para aquele e-mail tem limite próprio por aparelho e fica
// fora da vaga da conta, que é a dos aparelhos desconhecidos (onde o atacante disputa). A assinatura
// cobre também User.sessionVersion (F15): trocar ou redefinir a senha, mudar o papel ou desativar sobe a
// versão, e os cookies antigos deixam de valer.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const COOKIE_DISPOSITIVO = "prumo.dispositivo";
export const VALIDADE_DISPOSITIVO_MS = 90 * 24 * 60 * 60_000;

const normalizar = (email: string) => email.trim().toLowerCase();
const assinar = (dados: string, sv: number, segredo: string) => createHmac("sha256", segredo).update(`dispositivo:${dados}|sv:${sv}`).digest("base64url");

/** Cookie novo para o e-mail na versão `sv` da sessão: v1.<e-mail>.<nonce>.<validade>.<assinatura>. */
export function emitirDispositivo(email: string, sv: number, agora = new Date(), segredo = process.env.AUTH_SECRET ?? ""): string {
  const dados = ["v1", Buffer.from(normalizar(email)).toString("base64url"), randomBytes(16).toString("base64url"), String(agora.getTime() + VALIDADE_DISPOSITIVO_MS)].join(".");
  return `${dados}.${assinar(dados, sv, segredo)}`;
}

/** O nonce do cookie, quando a assinatura confere (com a versão `sv` atual), o e-mail é o do login e não venceu; senão null. */
export function lerDispositivo(cookie: string | null | undefined, email: string, sv: number, agora = new Date(), segredo = process.env.AUTH_SECRET ?? ""): string | null {
  const partes = (cookie ?? "").split(".");
  if (partes.length !== 5 || partes[0] !== "v1") return null;
  const [, emailCodificado, nonce, validade, assinatura] = partes;
  const esperada = Buffer.from(assinar(partes.slice(0, 4).join("."), sv, segredo));
  const recebida = Buffer.from(assinatura);
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  if (Buffer.from(emailCodificado, "base64url").toString() !== normalizar(email) || !(Number(validade) > agora.getTime())) return null;
  return nonce;
}

/** Valor de um cookie no cabeçalho Cookie. */
export function cookieDe(cabecalho: string | null | undefined, nome = COOKIE_DISPOSITIVO): string | undefined {
  for (const par of (cabecalho ?? "").split(";")) {
    const i = par.indexOf("=");
    if (i > 0 && par.slice(0, i).trim() === nome) return par.slice(i + 1).trim();
  }
  return undefined;
}
