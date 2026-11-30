// Importação de lançamentos manuais (spec 08). Diferente do importador genérico, a validação
// também olha o grupo (linhas com o mesmo número formam um lançamento que precisa fechar).
import { prisma } from "@/lib/db";
import type { ActionState } from "@/lib/acao";
import { registrar } from "@/lib/auditoria";
import { importar } from "@/lib/importar/csv";
import { textoDo, type Previa } from "@/lib/importar/servidor";
import { CAMPOS_LANCAMENTOS, agruparLancamentos, normalizarNome, validarLinhaLancamento, type ContextoLancamentos, type LinhaLancamento } from "@/lib/contabil/lancamentos";
import { createJournal, fotoLancamento, nextNumber } from "./razao";

async function contexto(): Promise<ContextoLancamentos> {
  const [contas, contatos, opcoes] = await Promise.all([
    prisma.account.findMany({ where: { archived: false }, select: { id: true, code: true } }),
    prisma.contact.findMany({ where: { archived: false }, select: { id: true, name: true } }),
    prisma.trackingOption.findMany({ where: { active: true, category: { active: true, position: { in: [1, 2] } } }, include: { category: true } }),
  ]);
  return {
    contas: new Map(contas.map((a) => [a.code, a.id])),
    contatos: new Map(contatos.map((c) => [normalizarNome(c.name), c.id])),
    rastreio: new Map(opcoes.map((o) => [normalizarNome(o.name), { id: o.id, posicao: o.category.position }])),
  };
}

async function ler(fd: FormData) {
  const ctx = await contexto();
  const { validas, erros } = importar<LinhaLancamento>(await textoDo(fd), {
    campos: CAMPOS_LANCAMENTOS,
    validar: (l, linha) => {
      l.linha = linha;
      return validarLinhaLancamento(l, ctx);
    },
  });
  const g = agruparLancamentos(validas);
  const todos = [...erros, ...g.erros].sort((a, b) => a.linha - b.linha);
  return { ctx, validas, grupos: g.grupos, erros: todos };
}

export async function previaLancamentos(fd: FormData): Promise<Previa> {
  const { validas, erros } = await ler(fd);
  const comErro = new Set(erros.filter((e) => e.linha > 1).map((e) => e.linha));
  const total = validas.length + new Set([...comErro].filter((n) => !validas.some((v) => v.linha === n))).size;
  return {
    total,
    validas: validas.filter((v) => !comErro.has(v.linha)).length,
    erros,
    amostra: validas.slice(0, 20).map((v) => ({
      data: v.data.toISOString().slice(0, 10),
      numero: v.numero,
      historico: v.historico,
      conta: v.conta,
      debito: v.debito ? String(v.debito) : "",
      credito: v.credito ? String(v.credito) : "",
      contato: v.contato,
      rastreio: v.rastreio,
    })),
  };
}

/** Grava cada grupo como um lançamento manual (rascunho ou lançado), numa transação só. */
export async function confirmarLancamentos(fd: FormData): Promise<ActionState> {
  try {
    const { ctx, grupos, erros } = await ler(fd);
    if (erros.length) return { error: `O arquivo tem ${erros.length} erro(s). Corrija e envie de novo.` };
    if (!grupos.length) return { error: "Nenhum lançamento para importar." };
    const lancado = String(fd.get("modo") ?? "") === "lancado";
    await prisma.$transaction(
      async (tx) => {
        for (const g of grupos) {
          const j = await createJournal(tx, {
            date: g.data,
            narration: g.historico,
            sourceType: "MANUAL",
            status: lancado ? "POSTED" : "DRAFT",
            number: await nextNumber(tx, "JOURNAL"),
            lines: g.linhas.map((l) => {
              const r = l.rastreio ? ctx.rastreio.get(normalizarNome(l.rastreio)) : undefined;
              return {
                accountId: ctx.contas.get(l.conta)!,
                debit: l.debito ?? 0,
                credit: l.credito ?? 0,
                description: l.historico,
                contactId: l.contato ? (ctx.contatos.get(normalizarNome(l.contato)) ?? null) : null,
                tracking1Id: r?.posicao === 1 ? r.id : null,
                tracking2Id: r?.posicao === 2 ? r.id : null,
              };
            }),
          });
          await registrar(tx, { entity: "Journal", entityId: j.id, action: "CREATE", after: await fotoLancamento(tx, j.id), summary: `Lançamento importado (arquivo: ${g.numero})` });
        }
      },
      { timeout: 60_000 },
    );
    return { ok: `${grupos.length} lançamento(s) importado(s) como ${lancado ? "lançados" : "rascunho"}.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Não foi possível importar o arquivo." };
  }
}
