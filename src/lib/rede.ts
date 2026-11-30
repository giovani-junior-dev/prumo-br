// Destino de webhook (spec 03, revisão): só https para host público. Sem isso, um webhook poderia
// fazer o servidor chamar serviços da rede interna (localhost, 10/8, metadados da nuvem em 169.254...).
// WEBHOOK_PERMITIR_PRIVADO=1 libera rede interna e http (desenvolvimento, integração na mesma rede).
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

// Faixas IPv4 que não são internet pública (registro de endereços especiais da IANA): base e bits do prefixo.
const FAIXAS_V4: [string, number][] = [
  ["0.0.0.0", 8], // "este host"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, metadados da nuvem
  ["172.16.0.0", 12],
  ["192.0.0.0", 24], // atribuições do IETF
  ["192.0.2.0", 24], // documentação
  ["192.88.99.0", 24], // relay 6to4
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmark
  ["198.51.100.0", 24], // documentação
  ["203.0.113.0", 24], // documentação
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservado, inclui 255.255.255.255
];

const v4Num = (ip: string) => ip.split(".").reduce((n, b) => n * 256 + Number(b), 0);
const prefixo = (n: number, bits: number) => Math.floor(n / 2 ** (32 - bits));

function v4Especial(ip: string): boolean {
  const n = v4Num(ip);
  return FAIXAS_V4.some(([base, bits]) => prefixo(n, bits) === prefixo(v4Num(base), bits));
}

/** IPv6 em 8 grupos de 16 bits (aceita "::" e IPv4 no fim). */
function grupos(ip: string): number[] {
  let s = ip.replace(/%.*$/, ""); // sem o índice de zona (fe80::1%eth0)
  const ultimo = s.lastIndexOf(":");
  if (s.slice(ultimo + 1).includes(".")) {
    const [a, b, c, d] = s.slice(ultimo + 1).split(".").map(Number);
    s = `${s.slice(0, ultimo + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const lado = (x: string) => (x ? x.split(":").map((g) => parseInt(g, 16)) : []);
  const [esq, dir] = s.split("::");
  if (dir === undefined) return lado(esq);
  const e = lado(esq);
  const d = lado(dir);
  return [...e, ...Array(8 - e.length - d.length).fill(0), ...d];
}

function v6Especial(ip: string): boolean {
  const g = grupos(ip);
  const zeros = (de: number, ate: number) => g.slice(de, ate).every((x) => x === 0);
  const v4 = (i: number) => [g[i] >> 8, g[i] & 255, g[i + 1] >> 8, g[i + 1] & 255].join(".");
  // IPv4 dentro do IPv6: mapeado (::ffff:a.b.c.d), compatível (::a.b.c.d, inclui :: e ::1), traduzido
  // (::ffff:0:a.b.c.d), NAT64 (64:ff9b::a.b.c.d) e 6to4 (2002:aabb:ccdd::). Vale a faixa do IPv4.
  if (zeros(0, 5) && (g[5] === 0xffff || g[5] === 0)) return v4Especial(v4(6));
  if (zeros(0, 4) && g[4] === 0xffff && g[5] === 0) return v4Especial(v4(6));
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return v4Especial(v4(6));
  if (g[0] === 0x2002) return v4Especial(v4(1));
  return (
    (g[0] === 0x64 && g[1] === 0xff9b) || // 64:ff9b:1::/48, NAT64 local
    (g[0] === 0x100 && zeros(1, 4)) || // 100::/64, descarte
    (g[0] === 0x2001 && g[1] < 0x200) || // 2001::/23: Teredo, benchmark, ORCHID
    (g[0] === 0x2001 && g[1] === 0xdb8) || // documentação
    (g[0] & 0xfff0) === 0x3ff0 || // 3fff::/20, documentação
    (g[0] & 0xfe00) === 0xfc00 || // fc00::/7, único local
    (g[0] & 0xffc0) === 0xfe80 || // fe80::/10, link-local
    (g[0] & 0xffc0) === 0xfec0 || // fec0::/10, site-local antigo
    g[0] >= 0xff00 // multicast
  );
}

/** IP que não é internet pública: loopback, privado, link-local, CGNAT, documentação, multicast, IPv6 com IPv4 especial dentro (R5). */
export function ipPrivado(ip: string): boolean {
  const limpo = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const tipo = isIP(limpo);
  return tipo === 4 ? v4Especial(limpo) : tipo === 6 ? v6Especial(limpo) : false;
}

export const permitirPrivado = () => process.env.WEBHOOK_PERMITIR_PRIVADO === "1";

/** Mensagem de erro (com "URL") quando o destino não é aceito, ou null. */
export function validarUrlWebhook(url: string, privadoLiberado = permitirPrivado()): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "Informe a URL completa do webhook, começando com https://.";
  }
  if (u.protocol !== "https:" && !(privadoLiberado && u.protocol === "http:")) return "A URL do webhook precisa usar https://.";
  if (privadoLiberado) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase(); // "localhost." é o mesmo host (F6)
  if (host === "localhost" || host.endsWith(".localhost") || ipPrivado(host)) return "A URL do webhook aponta para a rede interna; use um endereço público.";
  return null;
}

export type Resolver = (host: string) => Promise<string[]>;

/** DNS do sistema: todos os IPs do host. */
export const resolverDns: Resolver = async (host) => (await lookup(host, { all: true })).map((r) => r.address);

/**
 * Confere de novo no envio: a URL e cada IP para onde o host resolve. Devolve o IP em que a conexão
 * deve ser feita (R5: sem segunda consulta ao DNS), ou null com WEBHOOK_PERMITIR_PRIVADO=1. Lança com
 * a mensagem do motivo.
 */
export async function exigirDestinoPublico(url: string, resolver: Resolver = resolverDns): Promise<string | null> {
  const erro = validarUrlWebhook(url);
  if (erro) throw new Error(erro);
  if (permitirPrivado()) return null;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : await resolver(host);
  if (!ips.length || ips.some(ipPrivado)) throw new Error("O host do webhook resolve para a rede interna; envio bloqueado.");
  return ips[0];
}
