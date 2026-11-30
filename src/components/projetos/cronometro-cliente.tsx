"use client";
import { useEffect, useState } from "react";
import { Square, Timer as TimerIcon } from "lucide-react";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { descartarCronometro, iniciarCronometro, pararCronometro } from "@/app/acoes/horas";

export interface TarefaCronometro {
  id: string;
  label: string;
}

const dois = (n: number) => String(n).padStart(2, "0");
function decorrido(desde: number, agora: number) {
  const s = Math.max(0, Math.floor((agora - desde) / 1000));
  return `${Math.floor(s / 3600)}:${dois(Math.floor((s % 3600) / 60))}:${dois(s % 60)}`;
}

/** Botão do cronômetro na barra do topo: inicia numa tarefa ou mostra o tempo correndo com parar e descartar. */
export function CronometroCliente({ rodando, tarefas }: { rodando: { startedAt: string; label: string } | null; tarefas: TarefaCronometro[] }) {
  const [agora, setAgora] = useState<number | null>(null);
  useEffect(() => {
    if (!rodando) return;
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [rodando]);

  if (rodando) {
    const desde = new Date(rodando.startedAt).getTime();
    return (
      <div className="flex items-center gap-1 rounded-md bg-white/10 py-0.5 pl-2 pr-0.5 text-[12.5px]" title={rodando.label}>
        <TimerIcon className="size-3.5 text-emerald-300" aria-hidden />
        <span className="max-w-[160px] truncate text-white/85">{rodando.label}</span>
        <span className="w-[58px] text-right font-mono tabular-nums" aria-label="Tempo decorrido">
          {agora === null ? "" : decorrido(desde, agora)}
        </span>
        <ActionButton action={pararCronometro} fields={{}} size="sm" variant="ghost" className="[&_button]:h-6 [&_button]:px-1.5 [&_button]:text-white [&_button:hover]:bg-white/15">
          <Square className="!size-3 fill-current" aria-hidden /> Parar
        </ActionButton>
        <ActionButton action={descartarCronometro} fields={{}} size="sm" variant="ghost" confirm="Descartar o cronômetro sem gravar as horas?" className="[&_button]:h-6 [&_button]:px-1.5 [&_button]:text-white/70 [&_button:hover]:bg-white/15">
          Descartar
        </ActionButton>
      </div>
    );
  }

  return (
    <FormDialog
      title="Iniciar cronômetro"
      description="O tempo corre até você parar. Ao parar, vira um apontamento de hoje."
      action={iniciarCronometro}
      submitLabel="Iniciar"
      trigger={
        <button type="button" className="rounded p-1.5 text-white/80 hover:bg-white/10 hover:text-white" aria-label="Cronômetro" title="Cronômetro">
          <TimerIcon className="size-[18px]" />
        </button>
      }
    >
      <Field label="Tarefa">
        <Select name="taskId" required defaultValue="">
          <option value="">Escolha…</option>
          {tarefas.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Descrição">
        <Input name="description" />
      </Field>
    </FormDialog>
  );
}
