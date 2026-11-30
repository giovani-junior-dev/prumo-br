import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { rotinas } from "@/lib/agenda";
import { PageHeader, Page } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { ActionButton } from "@/components/ui/form";
import { rodarAgora } from "@/app/acoes/rotinas";

export const metadata = { title: "Rotinas automáticas" };

const quando = (d: Date | null) => (d ? d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "Nunca rodou");

export default async function Rotinas() {
  const user = await exigirAdmin("/configuracoes");
  const admin = user.role === "ADMIN";
  const lista = rotinas();
  const runs = await prisma.jobRun.findMany({ where: { key: { in: lista.map((r) => r.chave) } } });
  const agora = new Date();
  return (
    <>
      <PageHeader crumbs={[{ label: "Configurações", href: "/configuracoes" }]} title="Rotinas automáticas" />
      <Page narrow className="max-w-[900px]">
        <div className="card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b bg-slate-50/80">
              <tr>
                <th className="th">Rotina</th>
                <th className="th">Última execução</th>
                <th className="th">Resultado</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {lista.map((r) => {
                const run = runs.find((x) => x.key === r.chave);
                const rodando = !!run?.lockedUntil && run.lockedUntil > agora;
                return (
                  <tr key={r.chave} className="align-top">
                    <td className="td">
                      <span className="font-medium text-slate-800">{r.titulo}</span>
                      <span className="block font-mono text-[11.5px] text-slate-500">{r.chave}</span>
                    </td>
                    <td className="td whitespace-nowrap tabular-nums">{quando(run?.lastRunAt ?? null)}</td>
                    <td className="td">
                      {rodando ? (
                        <Badge tone="info">Rodando</Badge>
                      ) : run?.lastStatus === "OK" ? (
                        <Badge tone="success">OK</Badge>
                      ) : run?.lastStatus === "ERRO" ? (
                        <Badge tone="danger">Erro</Badge>
                      ) : run?.lastStatus === "DESLIGADO" ? (
                        <Badge tone="muted">Desligado</Badge>
                      ) : (
                        <Badge tone="muted">—</Badge>
                      )}
                      {run?.lastMessage && <span className="mt-0.5 block text-[12px] text-slate-600">{run.lastMessage}</span>}
                    </td>
                    <td className="td text-right">
                      {admin && (
                        <ActionButton action={rodarAgora} fields={{ chave: r.chave }} size="sm">
                          Rodar agora
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[12px] text-slate-500">
          O servidor roda as rotinas 30 segundos depois de subir e a cada 15 minutos. Com várias instâncias, defina AGENDA_DESLIGADA=1 e agende <code>npm run agenda</code> no cron ou no Agendador de Tarefas do Windows.
        </p>
      </Page>
    </>
  );
}
