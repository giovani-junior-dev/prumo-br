// Endereço público do sistema para montar links de e-mail (convite, redefinição de senha, link
// público da fatura). Nunca vem dos cabeçalhos da requisição (Host e os repassados pelo proxy), que
// quem pede escolhe (spec 14, R1). Ordem: APP_URL → AUTH_URL → em produção, erro; fora dela, localhost na PORT.
import { isIP } from "node:net";
import { headers } from "next/headers";

export type Env = Record<string, string | undefined>;

export function enderecoBase(env: Env = process.env): string {
  const url = env.APP_URL || env.AUTH_URL?.replace(/\/api\/auth\/?$/, "");
  if (url) return url.replace(/\/$/, "");
  if (env.NODE_ENV === "production") throw new Error("Configure APP_URL no .env com o endereço público do sistema (ex.: https://financeiro.suaempresa.com.br) para gerar os links de e-mail.");
  return `http://localhost:${env.PORT ?? 3000}`;
}

export const IP_DESCONHECIDO = "desconhecido";

/**
 * IP do cliente para os limites de tentativa (R4). X-Forwarded-For só vale atrás de proxy confiável:
 * com PROXY_CONFIAVEIS=n, é o n-ésimo valor a partir da direita (o que o primeiro proxy confiável viu;
 * os valores antes dele, o cliente escreve). Sem a variável, o cabeçalho é ignorado.
 */
export function ipDe(h: Pick<Headers, "get">, env: Env = process.env): string {
  const n = Number(env.PROXY_CONFIAVEIS);
  if (!Number.isInteger(n) || n < 1) return IP_DESCONHECIDO;
  const lista = (h.get("x-forwarded-for") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const ip = lista[Math.max(0, lista.length - n)] ?? "";
  return isIP(ip) ? ip : IP_DESCONHECIDO; // só IP de verdade vira chave de limite (F16)
}

export async function ipDaRequisicao(): Promise<string> {
  try {
    return ipDe(await headers());
  } catch {
    return IP_DESCONHECIDO;
  }
}
