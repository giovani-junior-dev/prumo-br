"use client";
import { salvarNotaRelatorio } from "@/app/acoes/relatorios";
import { ActionForm, Submit } from "@/components/ui/form";
import { Textarea } from "@/components/ui/input";
import { LIMITES } from "@/lib/limites";

/** Nota livre do usuário no rodapé do relatório, guardada por período. */
export function ReportNoteForm({ slug, period, text, canWrite }: { slug: string; period: string; text: string; canWrite: boolean }) {
  if (!canWrite) return text ? <p className="mt-4 whitespace-pre-line border-t pt-3 text-[12.5px] text-slate-700">{text}</p> : null;
  return (
    <ActionForm action={salvarNotaRelatorio} className="no-print mt-4 border-t pt-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="periodo" value={period} />
      <label className="block">
        <span className="field-label">Nota do relatório (só você vê, neste período)</span>
        <Textarea name="texto" defaultValue={text} rows={2} maxLength={LIMITES.notaRelatorio} placeholder="Ex.: receita de novembro inclui contrato anual antecipado." />
      </label>
      <div className="mt-2 flex justify-end">
        <Submit size="sm" variant="outline">
          Salvar nota
        </Submit>
      </div>
    </ActionForm>
  );
}
