"use client";
import Link from "next/link";
import { useState } from "react";
import { ActionForm, Submit, type Act } from "@/components/ui/form";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { METODOS, RATEIOS, type Metodo, type Rateio } from "@/lib/contabil/depreciacao";
import { METODO_LABEL, RATEIO_LABEL } from "@/lib/ativos/rotulos";

export interface TipoOpcao {
  id: string;
  name: string;
  method: string;
  rate: number | null;
  lifeMonths: number | null;
  averaging: string;
}

export interface AtivoEdicao {
  id?: string;
  name: string;
  description: string;
  serial: string;
  typeId: string;
  purchaseDate: string;
  purchasePrice: string;
  startDate: string;
  warrantyUntil: string;
  method: string;
  rate: string;
  lifeMonths: string;
  averaging: string;
  residual: string;
}

const texto = (n: number | null) => (n === null ? "" : String(n).replace(".", ","));

/** Cadastro do ativo: escolher o tipo preenche método, taxa, vida útil e rateio; o ativo pode mudar. */
export function AtivoForm({ action, tipos, ativo, cancelHref }: { action: Act; tipos: TipoOpcao[]; ativo: AtivoEdicao; cancelHref: string }) {
  const [padrao, setPadrao] = useState({ method: ativo.method, rate: ativo.rate, lifeMonths: ativo.lifeMonths, averaging: ativo.averaging });
  const escolherTipo = (id: string) => {
    const t = tipos.find((x) => x.id === id);
    if (t) setPadrao({ method: t.method, rate: texto(t.rate), lifeMonths: texto(t.lifeMonths), averaging: t.averaging });
  };
  return (
    <ActionForm action={action} className="card max-w-3xl space-y-4 p-5">
      {ativo.id && <input type="hidden" name="id" value={ativo.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome do ativo">
          <Input name="name" defaultValue={ativo.name} required />
        </Field>
        <Field label="Tipo" hint="O tipo traz as contas e o método padrão.">
          <Select name="typeId" defaultValue={ativo.typeId} onChange={(e) => escolherTipo(e.target.value)}>
            <option value="">Escolha o tipo</option>
            {tipos.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Número de série ou placa">
          <Input name="serial" defaultValue={ativo.serial} />
        </Field>
        <Field label="Garantia até">
          <Input type="date" name="warrantyUntil" defaultValue={ativo.warrantyUntil} />
        </Field>
        <Field label="Descrição" className="sm:col-span-2">
          <Textarea name="description" defaultValue={ativo.description} />
        </Field>
      </div>

      <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-3">
        <legend className="mb-1 text-[13px] font-semibold text-slate-700">Compra</legend>
        <Field label="Data da compra">
          <Input type="date" name="purchaseDate" defaultValue={ativo.purchaseDate} />
        </Field>
        <Field label="Custo (R$)">
          <Input name="purchasePrice" defaultValue={ativo.purchasePrice} placeholder="0,00" className="text-right" inputMode="decimal" />
        </Field>
        <Field label="Valor residual (R$)">
          <Input name="residual" defaultValue={ativo.residual} placeholder="0,00" className="text-right" inputMode="decimal" />
        </Field>
      </fieldset>

      <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-3">
        <legend className="mb-1 text-[13px] font-semibold text-slate-700">Depreciação</legend>
        <Field label="Método">
          <Select name="method" value={padrao.method} onChange={(e) => setPadrao({ ...padrao, method: e.target.value as Metodo })}>
            {METODOS.map((m) => (
              <option key={m} value={m}>
                {METODO_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Taxa anual (%)" hint="Ou informe a vida útil.">
          <Input name="rate" value={padrao.rate} onChange={(e) => setPadrao({ ...padrao, rate: e.target.value })} className="text-right" inputMode="decimal" />
        </Field>
        <Field label="Vida útil (meses)">
          <Input name="lifeMonths" value={padrao.lifeMonths} onChange={(e) => setPadrao({ ...padrao, lifeMonths: e.target.value })} className="text-right" inputMode="numeric" />
        </Field>
        <Field label="Rateio do primeiro mês">
          <Select name="averaging" value={padrao.averaging} onChange={(e) => setPadrao({ ...padrao, averaging: e.target.value as Rateio })}>
            {RATEIOS.map((r) => (
              <option key={r} value={r}>
                {RATEIO_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Início da depreciação" hint="Vazio = data da compra.">
          <Input type="date" name="startDate" defaultValue={ativo.startDate} />
        </Field>
      </fieldset>

      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button asChild variant="outline">
          <Link href={cancelHref}>Cancelar</Link>
        </Button>
        <Submit variant="outline" name="intent" value="salvar">
          Salvar rascunho
        </Submit>
        <Submit name="intent" value="registrar">
          Salvar e registrar
        </Submit>
      </div>
    </ActionForm>
  );
}
