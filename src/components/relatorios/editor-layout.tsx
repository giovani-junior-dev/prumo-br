"use client";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { salvarPersonalizado } from "@/app/acoes/personalizados";
import { ActionForm, Submit } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { aplicarLayout, GROUP_LABEL, type ReportLayout } from "@/lib/relatorios/layout";
import type { Report } from "@/lib/servicos/relatorios";
import { ReportTable } from "./tabela-relatorio";
import { LIMITES } from "@/lib/limites";

type Col = { from: number; title: string; on: boolean };

/** Editor de layout com prévia ao vivo: o layout é aplicado no navegador sobre o relatório base. */
export function LayoutEditor({ id, name, params, base, initial, canWrite }: { id: string; name: string; params: string; base: Report; initial: ReportLayout; canWrite: boolean }) {
  const [nome, setNome] = useState(name);
  const [hidden, setHidden] = useState<string[]>(initial.hiddenRows ?? []);
  const [texts, setTexts] = useState(initial.textRows ?? []);
  const [breaks, setBreaks] = useState<string[]>(initial.breaks ?? []);
  const [cols, setCols] = useState<Col[]>(() => {
    const chosen = initial.columns ?? [];
    const list: Col[] = chosen.map((c) => ({ from: c.from, title: c.title ?? "", on: true }));
    base.columns.forEach((_, i) => !list.some((c) => c.from === i) && list.push({ from: i, title: "", on: !chosen.length }));
    return list;
  });
  const [groupBy, setGroupBy] = useState(initial.groupBy ?? "");
  const [footer, setFooter] = useState(initial.footer ?? "");
  const [logo, setLogo] = useState(initial.showLogo ?? false);
  const [notes, setNotes] = useState(initial.notes ?? "");
  const [textAfter, setTextAfter] = useState("");
  const [textValue, setTextValue] = useState("");
  const [breakAfter, setBreakAfter] = useState("");

  const labels = useMemo(() => [...new Set(base.rows.filter((r) => r.kind !== "blank").map((r) => String(r.cells[0] ?? "")).filter(Boolean))], [base]);
  const columnsChanged = cols.some((c, i) => !c.on || c.title || c.from !== i);
  const layout: ReportLayout = {
    ...(hidden.length ? { hiddenRows: hidden } : {}),
    ...(texts.length ? { textRows: texts } : {}),
    ...(breaks.length ? { breaks } : {}),
    ...(columnsChanged ? { columns: cols.filter((c) => c.on).map((c) => (c.title ? { from: c.from, title: c.title } : { from: c.from })) } : {}),
    ...(groupBy ? { groupBy } : {}),
    ...(footer ? { footer } : {}),
    ...(logo ? { showLogo: true } : {}),
    ...(notes ? { notes } : {}),
  };
  const preview = aplicarLayout({ ...base, title: nome || base.title }, layout);
  const move = (i: number, d: -1 | 1) =>
    setCols((cur) => {
      const next = [...cur];
      const j = i + d;
      if (j < 0 || j >= next.length) return cur;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <div className="grid gap-5 xl:grid-cols-[360px_1fr]">
      <ActionForm action={salvarPersonalizado} className="card h-fit min-w-0 space-y-4 px-4 py-4">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="params" value={params} />
        <input type="hidden" name="layout" value={JSON.stringify(layout)} />
        <label className="block">
          <span className="field-label">Nome do relatório</span>
          <Input name="nome" value={nome} onChange={(e) => setNome(e.target.value)} disabled={!canWrite} />
        </label>

        <fieldset>
          <legend className="field-label">Colunas (marque, renomeie e reordene)</legend>
          <ul className="space-y-1">
            {cols.map((c, i) => (
              <li key={c.from} className="flex items-center gap-1.5">
                <input type="checkbox" checked={c.on} onChange={(e) => setCols((cur) => cur.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} className="size-4 accent-brand-700" aria-label={`Mostrar ${base.columns[c.from]}`} />
                <Input value={c.title} maxLength={LIMITES.nome} placeholder={base.columns[c.from]} onChange={(e) => setCols((cur) => cur.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} className="h-7 flex-1 text-[12.5px]" />
                <button type="button" onClick={() => move(i, -1)} className="rounded p-1 hover:bg-slate-100" aria-label="Subir">
                  <ArrowUp className="size-3.5" />
                </button>
                <button type="button" onClick={() => move(i, 1)} className="rounded p-1 hover:bg-slate-100" aria-label="Descer">
                  <ArrowDown className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </fieldset>

        {!!base.groupable?.length && (
          <label className="block">
            <span className="field-label">Agrupar por</span>
            <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              <option value="">Sem agrupamento</option>
              {base.groupable.map((g) => (
                <option key={g} value={g}>
                  {GROUP_LABEL[g] ?? g}
                </option>
              ))}
            </Select>
          </label>
        )}

        <fieldset>
          <legend className="field-label">Linhas visíveis</legend>
          <div className="max-h-48 space-y-0.5 overflow-y-auto rounded border px-2 py-1">
            {labels.map((l) => (
              <label key={l} className="flex items-center gap-2 text-[12.5px]">
                <input type="checkbox" checked={!hidden.includes(l)} onChange={(e) => setHidden((cur) => (e.target.checked ? cur.filter((x) => x !== l) : [...cur, l]))} className="size-3.5 accent-brand-700" />
                <span className="truncate">{l}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-1.5">
          <legend className="field-label">Linhas de texto</legend>
          {texts.map((t, i) => (
            <div key={i} className="flex items-start gap-1 text-[12.5px]">
              <span className="flex-1">
                <b>{t.after || "No topo"}:</b> {t.text}
              </span>
              <button type="button" onClick={() => setTexts((cur) => cur.filter((_, k) => k !== i))} className="rounded p-0.5 hover:bg-slate-100" aria-label="Remover texto">
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          <Select value={textAfter} onChange={(e) => setTextAfter(e.target.value)} className="text-[12.5px]">
            <option value="">No topo</option>
            {labels.map((l) => (
              <option key={l} value={l}>
                Depois de: {l}
              </option>
            ))}
          </Select>
          <div className="flex gap-1.5">
            <Input value={textValue} onChange={(e) => setTextValue(e.target.value)} maxLength={LIMITES.observacao} placeholder="Texto" className="h-7 text-[12.5px]" />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                if (!textValue.trim()) return;
                setTexts((cur) => [...cur, { after: textAfter, text: textValue.trim() }]);
                setTextValue("");
              }}
            >
              Incluir
            </Button>
          </div>
        </fieldset>

        <fieldset className="space-y-1.5">
          <legend className="field-label">Quebras de seção</legend>
          {breaks.map((b) => (
            <div key={b} className="flex items-center gap-1 text-[12.5px]">
              <span className="flex-1 truncate">Depois de: {b}</span>
              <button type="button" onClick={() => setBreaks((cur) => cur.filter((x) => x !== b))} className="rounded p-0.5 hover:bg-slate-100" aria-label="Remover quebra">
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          <div className="flex gap-1.5">
            <Select value={breakAfter} onChange={(e) => setBreakAfter(e.target.value)} className="text-[12.5px]">
              <option value="">Escolha a linha…</option>
              {labels.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
            <Button type="button" size="sm" variant="outline" onClick={() => breakAfter && !breaks.includes(breakAfter) && setBreaks((cur) => [...cur, breakAfter])}>
              Incluir
            </Button>
          </div>
        </fieldset>

        <label className="block">
          <span className="field-label">Notas</span>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={LIMITES.observacao} />
        </label>
        <label className="block">
          <span className="field-label">Rodapé do PDF</span>
          <Input value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Ex.: uso interno" maxLength={LIMITES.observacao} />
        </label>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={logo} onChange={(e) => setLogo(e.target.checked)} className="size-4 accent-brand-700" />
          Mostrar o logo da empresa no PDF
        </label>
        {canWrite && <Submit className="w-full">Salvar relatório</Submit>}
      </ActionForm>
      <div className="min-w-0">
        <p className="mb-2 text-[12px] text-slate-500">Prévia ao vivo. O PDF usa o que foi salvo.</p>
        <ReportTable report={preview} />
        {preview.footer && <p className="mx-auto mt-2 max-w-5xl text-center text-[11.5px] text-slate-500">{preview.footer}</p>}
      </div>
    </div>
  );
}
