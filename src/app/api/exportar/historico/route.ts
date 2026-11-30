import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { csvResponse, toCsv } from "@/lib/exportar";
import { parseDate } from "@/lib/contabil/datas";
import { historico, ROTULO_ACAO, ROTULO_REGISTRO } from "@/lib/servicos/auditoria-painel";

const valor = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** CSV do relatório de histórico e notas, com os mesmos filtros da tela (spec 08, C28). */
export async function GET(req: Request) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const q = new URL(req.url).searchParams;
  const linhas = await historico({ de: parseDate(q.get("de")), ate: parseDate(q.get("ate")), usuario: q.get("usuario") ?? "", tipo: q.get("tipo") ?? "", acao: q.get("acao") ?? "" }, 10_000, { admin: user.role === "ADMIN" });
  return csvResponse(
    toCsv(
      ["Data e hora", "Usuário", "Registro", "Id", "Ação", "Resumo", "Antes e depois"],
      linhas.map((l) => [
        l.at.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }),
        l.userName,
        ROTULO_REGISTRO[l.entity] ?? l.entity,
        l.entityId,
        ROTULO_ACAO[l.acao] ?? l.acao,
        l.resumo,
        Object.entries(l.diferenca)
          .map(([k, d]) => `${k}: ${valor(d.antes)} → ${valor(d.depois)}`)
          .join(" | "),
      ]),
    ),
    "historico",
  );
}
