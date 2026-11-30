import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeftRight } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { contarMescla } from "@/lib/servicos/contatos";
import { planoMescla } from "@/lib/contabil/contatos";
import { PageHeader, Page, Alert } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ActionForm, Submit } from "@/components/ui/form";
import { param, type SearchParams } from "@/lib/utils";
import { confirmarMescla } from "@/app/acoes/contatos";

export const metadata: Metadata = { title: "Mesclar contatos" };

export default async function Mesclar({ searchParams }: { searchParams: SearchParams }) {
  await exigirEscrita("/contatos");
  const sp = await searchParams;
  const manterId = param(sp, "manter");
  const mesclarId = param(sp, "mesclar");
  const [manter, mesclar] = await Promise.all([
    manterId ? prisma.contact.findUnique({ where: { id: manterId } }) : null,
    mesclarId ? prisma.contact.findUnique({ where: { id: mesclarId } }) : null,
  ]);
  const valido = manter && mesclar && manter.id !== mesclar.id;
  const plano = valido ? planoMescla(await contarMescla(mesclar.id)) : [];

  return (
    <>
      <PageHeader crumbs={[{ label: "Contatos", href: "/contatos" }]} title="Mesclar contatos" />
      <Page narrow className="max-w-[760px] space-y-4">
        {!valido ? (
          <Alert tone="warning">
            Selecione dois contatos diferentes na{" "}
            <Link href="/contatos" className="underline">
              lista de contatos
            </Link>{" "}
            e use &quot;Mesclar&quot;.
          </Alert>
        ) : (
          <>
            <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
              <Card>
                <CardHeader title="Será mesclado e arquivado" />
                <CardBody>
                  <p className="font-semibold text-slate-800">{mesclar.name}</p>
                  <p className="text-[12.5px] text-slate-500">{mesclar.document || "Sem CPF/CNPJ"}</p>
                </CardBody>
              </Card>
              <Button asChild variant="ghost" size="sm" title="Inverter: manter o outro">
                <Link href={`/contatos/mesclar?manter=${mesclar.id}&mesclar=${manter.id}`} aria-label="Inverter os contatos">
                  <ArrowLeftRight /> Inverter
                </Link>
              </Button>
              <Card>
                <CardHeader title="Fica com tudo" />
                <CardBody>
                  <p className="font-semibold text-slate-800">{manter.name}</p>
                  <p className="text-[12.5px] text-slate-500">{manter.document || "Sem CPF/CNPJ"}</p>
                </CardBody>
              </Card>
            </div>
            <Card>
              <CardHeader title={`O que passa de ${mesclar.name} para ${manter.name}`} />
              <CardBody>
                <ul className="grid gap-1 text-[13px] sm:grid-cols-2">
                  {plano.map((p) => (
                    <li key={p.chave} className={p.quantidade ? "text-slate-800" : "text-slate-400"}>
                      {p.texto}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[12.5px] text-slate-500">
                  {mesclar.name} fica arquivado com a nota &quot;Mesclado em {manter.name}&quot;. A mescla fica registrada na auditoria e não pode ser desfeita por aqui.
                </p>
                <ActionForm action={confirmarMescla} className="mt-4 flex items-center gap-2">
                  <input type="hidden" name="manter" value={manter.id} />
                  <input type="hidden" name="mesclar" value={mesclar.id} />
                  <Link href="/contatos" className="mr-auto text-[13px] text-slate-600 hover:underline">
                    Cancelar
                  </Link>
                  <Submit>Confirmar mescla</Submit>
                </ActionForm>
              </CardBody>
            </Card>
          </>
        )}
      </Page>
    </>
  );
}
