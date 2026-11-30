// Guarda de papel por rota, conferida no proxy (src/proxy.ts) antes de a página começar o streaming
// (um redirect() dentro da página, depois do loading.tsx, pode sair como 200 + redirect no cliente).
// Função pura, sem dependências de Node. exigirAdmin/exigirEscrita seguem nas páginas
// como segunda camada.

const SEGMENTOS_DE_ESCRITA = new Set(["novo", "nova", "editar", "importar", "faturar", "vincular", "mesclar"]);
/** Subrotas de /vendas/produtos que não são id de produto (spec 06). */
const SUBROTAS_DE_PRODUTOS = new Set(["novo", "importar", "ajustes", "categorias"]);
/** Telas de /contabilidade/bancos que só gravam (spec 13, Z12). */
const TELAS_DE_ESCRITA_DO_BANCO = new Set(["avulso", "transferir"]);

/** Rota pai para onde LEITURA volta numa tela de escrita, ou null quando a rota não é de escrita. */
function paiDaTelaDeEscrita(partes: string[]): string | null {
  const ultimo = partes[partes.length - 1];
  const junta = (ps: string[]) => "/" + ps.join("/");
  // exceções com destino próprio
  if (partes.length === 4 && partes[0] === "contabilidade" && partes[1] === "bancos" && ultimo === "importar") return junta([...partes.slice(0, 3), "transacoes"]);
  // pagamento/recebimento avulso e transferência lançam no banco (spec 13, Z12)
  if (partes.length === 3 && partes[0] === "contabilidade" && partes[1] === "bancos" && TELAS_DE_ESCRITA_DO_BANCO.has(ultimo)) return "/contabilidade/bancos";
  // edição do produto: /vendas/produtos/:id, menos as subrotas fixas da lista de produtos
  if (partes.length === 3 && partes[0] === "vendas" && partes[1] === "produtos" && !SUBROTAS_DE_PRODUTOS.has(ultimo)) return "/vendas/produtos";
  if (partes.length >= 2 && SEGMENTOS_DE_ESCRITA.has(ultimo)) return junta(partes.slice(0, -1));
  return null;
}

/**
 * Para onde mandar o papel que não pode abrir a rota (já com o aviso), ou null quando pode.
 * /configuracoes/<subrota> só ADMIN; telas de escrita só ADMIN e FINANCEIRO.
 */
export function destinoPorPapel(pathname: string, role: string | undefined): string | null {
  if (pathname.startsWith("/api/")) return null;
  const partes = pathname.split("/").filter(Boolean);
  if (partes[0] === "configuracoes" && partes.length > 1) return role === "ADMIN" ? null : "/configuracoes?aviso=so-administrador";
  if (role === "ADMIN" || role === "FINANCEIRO") return null;
  const pai = paiDaTelaDeEscrita(partes);
  return pai ? `${pai}?aviso=somente-leitura` : null;
}
