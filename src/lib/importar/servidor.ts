// Lado servidor do importador: lê o arquivo (ou texto colado) do FormData, monta a prévia sem gravar
// e, ao confirmar, grava todas as linhas numa transação só. As actions de cada tela chamam estas
// funções dentro de acao(papel, fn), com os campos e a função `gravar` da entidade.
import { prisma, type Tx } from "@/lib/db";
import type { ActionState } from "@/lib/acao";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";
import { importar, type CampoCsv, type ErroCsv, type OpcoesImportar } from "./csv";

export interface ConfigImportacao<T> extends OpcoesImportar<T> {
  campos: CampoCsv[];
  /** Grava as linhas válidas; roda dentro da transação. Devolve a mensagem de sucesso. */
  gravar: (tx: Tx, linhas: T[]) => Promise<string>;
  /** Spec 04: grava as linhas válidas e deixa de fora as com erro (erro no cabeçalho continua barrando). */
  parcial?: boolean;
}

export interface Previa {
  total: number;
  validas: number;
  erros: ErroCsv[];
  /** Até 20 linhas válidas, com os valores em texto (o componente formata por tipo). */
  amostra: Record<string, string>[];
  /** Texto extra da tela que chamou (ex.: quantos serão criados e quantos atualizados). */
  resumo?: string;
}

/** Texto do arquivo enviado (campo `arquivo`) ou colado (campo `texto`). UTF-8, com recuo para Latin-1. */
export async function textoDo(fd: FormData): Promise<string> {
  const arquivo = fd.get("arquivo");
  if (arquivo instanceof File && arquivo.size > 0) {
    if (arquivo.size > LIMITES_ARQUIVO.csv.bytes) throw new Error(LIMITES_ARQUIVO.csv.mensagem);
    const buf = Buffer.from(await arquivo.arrayBuffer());
    const utf8 = buf.toString("utf8");
    return utf8.includes("�") ? buf.toString("latin1") : utf8;
  }
  const texto = String(fd.get("texto") ?? "");
  if (!texto.trim()) throw new Error("Escolha um arquivo CSV.");
  if (texto.length > LIMITES_ARQUIVO.csv.bytes) throw new Error(LIMITES_ARQUIVO.csv.mensagem);
  return texto;
}

const paraTexto = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? "" : String(v));

/** Passo 2: lê e valida, sem gravar. */
export async function previaImportacao<T>(fd: FormData, cfg: ConfigImportacao<T>): Promise<Previa> {
  const { validas, erros } = importar<T>(await textoDo(fd), cfg);
  const linhasComErro = new Set(erros.filter((e) => e.linha > 1).map((e) => e.linha)).size;
  return {
    total: validas.length + linhasComErro,
    validas: validas.length,
    erros,
    amostra: validas.slice(0, 20).map((v) => Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, paraTexto(x)]))),
  };
}

/** Passo 3: grava tudo numa transação; com qualquer erro no arquivo, não grava nada. */
export async function confirmarImportacao<T>(fd: FormData, cfg: ConfigImportacao<T>): Promise<ActionState> {
  try {
    const { validas, erros } = importar<T>(await textoDo(fd), cfg);
    const noCabecalho = erros.some((e) => e.linha === 1);
    if (erros.length && (!cfg.parcial || noCabecalho)) return { error: `O arquivo tem ${erros.length} erro(s). Corrija e envie de novo.` };
    if (!validas.length) return { error: "Nenhuma linha para importar." };
    const ok = await prisma.$transaction((tx) => cfg.gravar(tx, validas), { timeout: 60_000 });
    const foraDaImportacao = new Set(erros.map((e) => e.linha)).size;
    return { ok: foraDaImportacao ? `${ok} ${foraDaImportacao} linha(s) com erro ficaram de fora.` : ok };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { error: "Uma das linhas repete um registro que já existe. Nada foi importado." };
    return { error: e instanceof Error ? e.message : "Não foi possível importar o arquivo." };
  }
}
