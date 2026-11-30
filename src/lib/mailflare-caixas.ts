// Caixas de envio do Mailflare (spec mailflare-caixa): lista as caixas da conta para o
// "Buscar caixas" da tela de servidor. Não é "use server"; a action que a usa está em @/app/acoes.
// A chave nunca aparece em erro nem em log. Sem dependência nova: fetch puro com tempo limite.
export const CHAVE_SEM_ADMIN =
  "Esta chave só envia. Copie o ID da caixa no Mailflare (Caixas › a caixa › ID mbx_...) ou use uma chave de admin para buscar.";

export interface CaixaMailflare {
  id: string;
  endereco: string;
}

/** GET {apiUrl}/api/v1/mailboxes com Bearer; 401/403 = chave sem permissão de admin; tempo limite 20 s. */
export async function listarCaixasMailflare(
  apiUrl: string,
  chave: string,
  opts?: { fetch?: typeof fetch; timeoutMs?: number },
): Promise<CaixaMailflare[]> {
  const fetchF = opts?.fetch ?? fetch;
  const sinal = AbortSignal.timeout(opts?.timeoutMs ?? 20_000);
  let res: Response;
  try {
    res = await fetchF(`${apiUrl.replace(/\/+$/, "")}/api/v1/mailboxes`, {
      method: "GET",
      headers: { Authorization: `Bearer ${chave}` },
      signal: sinal,
    });
  } catch (e) {
    if (sinal.aborted || (e instanceof Error && e.name === "TimeoutError")) throw new Error("Mailflare não respondeu em 20 s.");
    throw new Error(`Mailflare respondeu erro de rede: ${String(e instanceof Error ? e.message : e).replaceAll(chave, "***")}`);
  }
  if (res.status === 401 || res.status === 403) throw new Error(CHAVE_SEM_ADMIN);
  if (!res.ok) throw new Error(`Mailflare respondeu ${res.status}: ${(await res.text()).slice(0, 200).replaceAll(chave, "***")}`);
  let j: unknown;
  try {
    j = JSON.parse(await res.text());
  } catch {
    throw new Error("Mailflare respondeu uma resposta inválida.");
  }
  const lista = (j as { mailboxes?: unknown }).mailboxes;
  if (!Array.isArray(lista)) throw new Error("Mailflare respondeu uma resposta inválida.");
  return lista
    .filter((caixa): caixa is { id: string; localPart: string; hostname: string } => {
      const c = caixa as { id?: unknown; localPart?: unknown; hostname?: unknown; disabled?: unknown };
      return !c.disabled && typeof c.id === "string" && typeof c.localPart === "string" && typeof c.hostname === "string";
    })
    .map((c) => ({ id: c.id, endereco: `${c.localPart}@${c.hostname}` }));
}
