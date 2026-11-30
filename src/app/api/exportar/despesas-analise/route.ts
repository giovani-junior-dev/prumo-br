// CSV da análise de despesas [CP16]: ?n1=conta|pessoa|mes|projeto&n2=...&inicio=&fim=&status=
import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { parseDate } from "@/lib/contabil/datas";
import { agruparDespesas, csvAnalise, type Dimensao } from "@/lib/contabil/despesas";
import { despesasParaAnalise } from "@/lib/servicos/despesas";

const DIMENSOES: Dimensao[] = ["conta", "pessoa", "mes", "projeto"];
const dim = (v: string | null) => (DIMENSOES.includes(v as Dimensao) ? (v as Dimensao) : null);

export async function GET(req: Request) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const sp = new URL(req.url).searchParams;
  const niveis = [dim(sp.get("n1")) ?? "conta", dim(sp.get("n2"))].filter((x): x is Dimensao => !!x);
  const ds = await despesasParaAnalise({ inicio: parseDate(sp.get("inicio")), fim: parseDate(sp.get("fim")), status: sp.get("status") ?? "" });
  const csv = "﻿" + csvAnalise(agruparDespesas(ds, niveis), niveis);
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="analise-despesas.csv"' } });
}
