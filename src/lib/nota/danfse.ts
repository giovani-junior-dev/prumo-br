// Cliente HTTP para o gerador de DANFSe (ReceitaFederal/calculadora-rtc-gerador-danfse, tag 1.0.0).
// POST /api/danfse?stc=<0|2> com o XML da NFS-e no corpo (Content-Type: application/xml).
import { ErroNota, TIMEOUT_NOTA_MS, executarFetchNota } from "./provedor";

export type SituacaoDanfse = "VALIDA" | "CANCELADA";

/** Retorna a URL configurada do gerador de DANFSe a partir do ambiente. */
export function urlDanfse(env: Record<string, string | undefined> = process.env): string {
  return env.DANFSE_URL ?? "";
}

/** Gera o PDF do DANFSe a partir do XML da NFS-e (stc=0 para válida, stc=2 para cancelada). */
export async function gerarDanfse(
  base: string,
  xml: Uint8Array,
  situacao: SituacaoDanfse,
  opts?: { fetch?: typeof fetch; timeoutMs?: number },
): Promise<Uint8Array> {
  const fetchFn = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? TIMEOUT_NOTA_MS;
  const stc = situacao === "CANCELADA" ? 2 : 0;
  const baseLimpa = base.replace(/\/+$/, "");

  const res = await executarFetchNota(
    fetchFn,
    `${baseLimpa}/api/danfse?stc=${stc}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/xml",
      },
      body: Buffer.from(xml),
    },
    timeoutMs,
    "o gerador de DANFSe",
  );

  if (!res.ok) {
    const temporaria = res.status === 429 || res.status >= 500;
    const detalhe = (await res.text()).trim().slice(0, 200) || "erro sem detalhes";
    throw new ErroNota(`DANFSe respondeu ${res.status}: ${detalhe}`, temporaria, res.status);
  }

  return new Uint8Array(await res.arrayBuffer());
}
