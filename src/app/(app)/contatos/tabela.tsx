"use client";
import { useState } from "react";
import Link from "next/link";
import { Archive, Combine, FolderPlus, RotateCcw } from "lucide-react";
import { acaoContatos } from "@/app/acoes/cadastros";
import { FormAcao, FormMessage, useAcaoSemReset } from "@/components/ui/form";
import { Avatar, EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { ThOrdenavel } from "@/components/listas/th-ordenavel";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { COLUNAS_CONTATOS, type ColunaContato } from "@/lib/contatos/filtro";
import type { Lista } from "@/lib/listas";
import { LIMITES } from "@/lib/limites";

type Row = {
  id: string;
  nome: string;
  email: string;
  telefone: string;
  documento: string;
  grupo: string;
  cidade: string;
  deve: number;
  devem: number;
  movimento: Date | null;
  tipos: string[];
  endereco: string;
};

const NUMERICAS: ColunaContato[] = ["deve", "devem"];

function celula(r: Row, c: ColunaContato) {
  if (c === "deve" || c === "devem") return r[c] ? formatBRL(r[c]) : "";
  if (c === "movimento") return r.movimento ? formatDate(r.movimento) : "";
  return r[c];
}

/** Tabela de contatos com seleção para ações em massa, colunas escolhidas e ordenação pelo cabeçalho. */
export function ContactTable({
  rows,
  colunas,
  grupos,
  write,
  archived,
  sp,
  lista,
}: {
  rows: Row[];
  colunas: ColunaContato[];
  grupos: { id: string; name: string }[];
  write: boolean;
  archived: boolean;
  sp: Record<string, string | undefined>;
  lista: Lista;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [grupo, setGrupo] = useState("");
  const { state, onSubmit: enviar, pending } = useAcaoSemReset(acaoContatos, undefined);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const btn = "flex items-center gap-1 rounded px-2 py-1 text-[12.5px] text-slate-600 hover:bg-slate-100 disabled:opacity-40";
  const th = { base: "/contatos", sp, lista };
  const rotulo = (c: ColunaContato) => COLUNAS_CONTATOS.find((x) => x.chave === c)?.rotulo ?? c;
  return (
    <FormAcao
      pending={pending}
      onSubmit={(e) => {
        enviar(e);
        setTimeout(() => setSel([]), 0);
      }}
    >
      {sel.map((id) => (
        <input key={id} type="hidden" name="ids" value={id} />
      ))}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <span className="text-[12.5px] text-slate-600">{sel.length} contatos selecionados</span>
        {write && (
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <select value={grupo} onChange={(e) => setGrupo(e.target.value)} name="groupId" aria-label="Grupo para adicionar" className="h-7 w-40 rounded border border-input bg-white px-1 text-[12.5px]">
              <option value="">Escolha o grupo</option>
              {grupos.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
              <option value="novo">+ Novo grupo…</option>
            </select>
            {grupo === "novo" && <input name="novoGrupo" maxLength={LIMITES.nomeCurto} placeholder="Nome do novo grupo" aria-label="Nome do novo grupo" className="h-7 w-40 rounded border border-input px-2 text-[12.5px]" />}
            <button name="op" value="grupo" disabled={!sel.length} className={btn}>
              <FolderPlus className="size-3.5" /> Adicionar ao grupo
            </button>
            <button name="op" value="mesclar" disabled={sel.length !== 2} className={btn} title="Selecione dois contatos: o primeiro fica, o segundo é mesclado nele">
              <Combine className="size-3.5" /> Mesclar
            </button>
            {archived ? (
              <button name="op" value="restaurar" disabled={!sel.length} className={btn}>
                <RotateCcw className="size-3.5" /> Restaurar
              </button>
            ) : (
              <button name="op" value="arquivar" disabled={!sel.length} className={btn}>
                <Archive className="size-3.5" /> Arquivar
              </button>
            )}
          </div>
        )}
      </div>
      <div className="px-4">
        <FormMessage state={state} />
      </div>
      {rows.length === 0 ? (
        <EmptyState title="Nenhum contato encontrado" description="Ajuste a busca e os filtros ou cadastre um novo contato." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b">
              <tr>
                <th className="th w-10">
                  <input
                    type="checkbox"
                    aria-label="Selecionar todos"
                    checked={sel.length === rows.length}
                    onChange={(e) => setSel(e.target.checked ? rows.map((r) => r.id) : [])}
                    className="size-4 accent-brand-700"
                  />
                </th>
                <ThOrdenavel {...th} ordem="nome">
                  Contato
                </ThOrdenavel>
                {colunas.map((c) => (
                  <ThOrdenavel key={c} {...th} ordem={c} className={NUMERICAS.includes(c) ? "text-right" : undefined}>
                    {rotulo(c)}
                  </ThOrdenavel>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className={sel.includes(r.id) ? "bg-brand-50/50" : "hover:bg-slate-50/70"}>
                  <td className="td align-top">
                    <input type="checkbox" checked={sel.includes(r.id)} onChange={() => toggle(r.id)} aria-label={`Selecionar ${r.nome}`} className="mt-1 size-4 accent-brand-700" />
                  </td>
                  <td className="td">
                    <div className="flex items-start gap-2.5">
                      <Avatar name={r.nome} />
                      <div className="min-w-0">
                        <Link href={`/contatos/${r.id}`} className="font-semibold text-slate-900 hover:underline">
                          {r.nome}
                        </Link>
                        {r.grupo && !colunas.includes("grupo") && (
                          <Badge tone="muted" className="ml-2">
                            {r.grupo}
                          </Badge>
                        )}
                        {r.endereco && <p className="truncate text-[12px] text-slate-500">{r.endereco}</p>}
                        {r.tipos.length > 0 && <p className="text-[12px] text-slate-500">{r.tipos.join(" e ")}</p>}
                      </div>
                    </div>
                  </td>
                  {colunas.map((c) => (
                    <td key={c} className={NUMERICAS.includes(c) ? "td num align-top" : "td align-top text-slate-700"}>
                      {celula(r, c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </FormAcao>
  );
}
