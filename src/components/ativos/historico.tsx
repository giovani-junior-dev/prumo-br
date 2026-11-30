import { prisma } from "@/lib/db";
import { Card, CardBody, CardHeader } from "@/components/ui/card";

/** Linha do tempo do ativo a partir da auditoria (spec 02): quem fez o quê e quando. */
export async function HistoricoAtivo({ assetId }: { assetId: string }) {
  const linhas = await prisma.auditLog.findMany({ where: { entity: "Asset", entityId: assetId }, orderBy: [{ at: "desc" }, { id: "desc" }], take: 100 });
  return (
    <Card>
      <CardHeader title="Histórico" />
      <CardBody>
        {linhas.length === 0 ? (
          <p className="text-[13px] text-slate-500">Nada registrado ainda.</p>
        ) : (
          <ol className="space-y-2">
            {linhas.map((h) => (
              <li key={h.id} className="flex gap-3 text-[13px]">
                <span className="w-[140px] shrink-0 tabular-nums text-slate-500">{h.at.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</span>
                <span>
                  <span className="font-medium text-slate-800">{h.summary}</span>
                  <span className="text-slate-400"> · {h.userName}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}
