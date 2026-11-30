// Backup cifrado dos dados (spec seguranca-dados, dev-3): arquivo "PRUMOBK1" | iv(12) | tag(16) |
// AES-256-GCM do zip com manifesto.json, dados.json e anexos/<Attachment.path>. A chave de cifração
// é chaveDerivada("backup"); sem a chave dos dados, nem o backup abre. Leitura e restauração usam o
// `prismaBase` (sem a extensão de cifragem), então o conteúdo cifrado entra e sai como está.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Prisma } from "@prisma/client";

const MAGICO = "PRUMOBK1";
const PADRAO_NOME = /^prumo-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.prumo$/;

export const PASTA_BACKUP = () => path.resolve(process.env.BACKUP_DIR || path.join(process.cwd(), "backups"));
/** Os anexos entram no backup pelo mesmo caminho relativo que oAttachment.path usa (STORAGE_DIR). */
export const PASTA_ANEXOS = () => path.resolve(process.env.STORAGE_DIR || path.join(process.cwd(), "storage", "anexos"));

interface ModeloDmmf {
  name: string;
  fields: { name: string; type: string }[];
}
const modelosDmmf = (): ModeloDmmf[] => (Prisma as unknown as { dmmf: { datamodel: { models: ModeloDmmf[] } } }).dmmf.datamodel.models;

const provedor = () => ((process.env.DATABASE_URL ?? "").startsWith("file:") ? "sqlite" : "postgresql");

export function nomeBackup(agora: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `prumo-backup-${agora.getUTCFullYear()}${p(agora.getUTCMonth() + 1)}${p(agora.getUTCDate())}-${p(agora.getUTCHours())}${p(agora.getUTCMinutes())}${p(agora.getUTCSeconds())}.prumo`;
}

export function dataDoNome(nome: string): Date | null {
  const m = PADRAO_NOME.exec(nome);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}

const nomesDeBackup = async (): Promise<string[]> =>
  (await readdir(PASTA_BACKUP()).catch(() => [] as string[])).filter((n) => PADRAO_NOME.test(n)).sort();

/** O mais novo backup da pasta, pela data do nome; null se não há nenhum. */
export async function ultimoBackup(): Promise<Date | null> {
  const nomes = await nomesDeBackup();
  if (nomes.length === 0) return null;
  return dataDoNome(nomes[nomes.length - 1]);
}

/** Fecha o zip com manifesto, dados e anexos e cifra. Devolve o caminho e o tamanho em bytes. */
export async function gerarBackup(agora: Date = new Date()): Promise<{ arquivo: string; bytes: number }> {
  const { prismaBase } = await import("@/lib/db");
  const { chaveDerivada } = await import("@/lib/cofre");
  const modelos = modelosDmmf();
  const clientes = prismaBase as unknown as Record<string, { findMany: () => Promise<Record<string, unknown>[]> }>;

  const dados: Record<string, unknown[]> = {};
  const tabelas: Record<string, number> = {};
  for (const m of modelos) {
    const linhas = await clientes[m.name].findMany();
    dados[m.name] = linhas;
    tabelas[m.name] = linhas.length;
  }
  const manifesto = { versao: 1, criadoEm: agora.toISOString(), provedor: provedor(), tabelas };

  const itens: Record<string, Uint8Array> = {
    "manifesto.json": strToU8(JSON.stringify(manifesto)),
    "dados.json": strToU8(JSON.stringify(dados)),
  };
  const pastaAnexos = PASTA_ANEXOS();
  const caminhos = [...new Set(((dados.Attachment ?? []) as { path: string }[]).map((a) => a.path))].sort();
  for (const rel of caminhos) {
    try {
      itens[`anexos/${rel}`] = new Uint8Array(await readFile(path.join(pastaAnexos, rel)));
    } catch {
      // anexo que sumiu do disco: segue sem ele, o registro volta pela restauração
    }
  }

  const zip = zipSync(itens, { level: 6 });
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chaveDerivada("backup"), iv);
  const corpo = Buffer.concat([cifra.update(zip), cifra.final()]);
  const conteudo = Buffer.concat([Buffer.from(MAGICO, "utf8"), iv, cifra.getAuthTag(), corpo]);

  const pasta = PASTA_BACKUP();
  await mkdir(pasta, { recursive: true });
  const arquivo = path.join(pasta, nomeBackup(agora));
  await writeFile(arquivo, conteudo);
  return { arquivo, bytes: conteudo.length };
}

const tiposEspeciais = (modelo: ModeloDmmf): Map<string, string> =>
  new Map(modelo.fields.filter((f) => f.type === "DateTime" || f.type === "Bytes").map((f) => [f.name, f.type]));

function converterLinhas(modelo: ModeloDmmf, linhas: unknown[]): Record<string, unknown>[] {
  const especiais = tiposEspeciais(modelo);
  return linhas.map((l) => {
    const linha = l as Record<string, unknown>;
    if (especiais.size === 0) return linha;
    const out: Record<string, unknown> = { ...linha };
    for (const [campo, tipo] of especiais) {
      const v = out[campo];
      if (v === null || v === undefined) continue;
      if (tipo === "DateTime") out[campo] = new Date(v as string);
      else out[campo] = Buffer.from((v as { data: number[] }).data ?? []);
    }
    return out;
  });
}

async function carregar(cliente: unknown, dados: Record<string, unknown[]>): Promise<{ tabelas: number; linhas: number }> {
  const modelos = modelosDmmf();
  const delegados = cliente as unknown as Record<string, { deleteMany: () => Promise<unknown>; createMany: (a: { data: unknown[] }) => Promise<unknown> }>;
  // ordem inversa da declaração do schema para apagar; ordem direta para gravar
  for (let i = modelos.length - 1; i >= 0; i--) await delegados[modelos[i].name].deleteMany();
  let linhas = 0;
  for (const m of modelos) {
    const linhasDoModelo = converterLinhas(m, dados[m.name] ?? []);
    if (linhasDoModelo.length > 0) await delegados[m.name].createMany({ data: linhasDoModelo });
    linhas += linhasDoModelo.length;
  }
  return { tabelas: modelos.length, linhas };
}

async function regravarAnexos(itens: Record<string, Uint8Array>): Promise<number> {
  const pasta = PASTA_ANEXOS();
  const { RE_CAMINHO_ANEXO } = await import("@/lib/anexos");
  let anexos = 0;
  for (const chave of Object.keys(itens)) {
    if (!chave.startsWith("anexos/")) continue;
    const rel = chave.slice("anexos/".length);
    if (!RE_CAMINHO_ANEXO.test(rel)) throw new Error("Backup inválido: caminho de anexo fora da pasta.");
    const destino = path.join(pasta, rel);
    await mkdir(path.dirname(destino), { recursive: true });
    await writeFile(destino, itens[chave]);
    anexos++;
  }
  return anexos;
}

/**
 * Recusa sem `confirmar` e recusa backup de outra chave. Apaga as linhas e grava as do backup por
 * `prismaBase`, com as FKs desligadas durante a carga (PRAGMA no SQLite, fora de transação; SET
 * session_replication_role = replica no PostgreSQL, dentro da transação) e regrava os anexos.
 */
export async function restaurarBackup(arquivo: string, opts: { confirmar: boolean }): Promise<{ tabelas: number; linhas: number; anexos: number }> {
  if (!opts.confirmar) throw new Error("A restauração substitui todos os dados: rode com --confirmar para confirmar.");
  const { chaveDerivada } = await import("@/lib/cofre");

  const bruto = await readFile(arquivo);
  if (bruto.subarray(0, MAGICO.length).toString("utf8") !== MAGICO) throw new Error("Arquivo de backup inválido.");
  const iv = bruto.subarray(MAGICO.length, MAGICO.length + 12);
  const tag = bruto.subarray(MAGICO.length + 12, MAGICO.length + 28);
  const corpo = bruto.subarray(MAGICO.length + 28);

  let zip: Uint8Array;
  try {
    const decifrador = createDecipheriv("aes-256-gcm", chaveDerivada("backup"), iv);
    decifrador.setAuthTag(tag);
    zip = Buffer.concat([decifrador.update(corpo), decifrador.final()]);
  } catch {
    throw new Error("Este backup é de outra chave dos dados.");
  }

  const itens = unzipSync(new Uint8Array(zip));
  const dados = JSON.parse(strFromU8(itens["dados.json"])) as Record<string, unknown[]>;

  // B3: recusa o backup inteiro antes de apagar qualquer linha ou gravar fora da pasta.
  const { RE_CAMINHO_ANEXO } = await import("@/lib/anexos");
  for (const chave of Object.keys(itens)) {
    if (chave.startsWith("anexos/") && !RE_CAMINHO_ANEXO.test(chave.slice("anexos/".length))) {
      throw new Error("Backup inválido: caminho de anexo fora da pasta.");
    }
  }
  for (const linha of (dados.Attachment ?? []) as { path?: unknown }[]) {
    if (typeof linha?.path !== "string" || !RE_CAMINHO_ANEXO.test(linha.path)) {
      throw new Error("Backup inválido: caminho de anexo fora da pasta.");
    }
  }

  const { prismaBase } = await import("@/lib/db");

  const ehSqlite = provedor() === "sqlite";
  let principal: { tabelas: number; linhas: number };
  if (ehSqlite) {
    // PRAGMA foreign_keys=OFF tem de ficar fora de transação (e fora de $transaction)
    await prismaBase.$executeRawUnsafe("PRAGMA foreign_keys=OFF");
    try {
      principal = await carregar(prismaBase, dados);
    } finally {
      await prismaBase.$executeRawUnsafe("PRAGMA foreign_keys=ON");
    }
  } else {
    principal = await prismaBase.$transaction(async (tx: { $executeRawUnsafe: (s: string) => Promise<unknown> }) => {
      await tx.$executeRawUnsafe("SET session_replication_role = replica");
      return carregar(tx, dados);
    });
  }

  const anexos = await regravarAnexos(itens);
  return { ...principal, anexos };
}

/** Função pura: quais nomes de arquivo a rotação mantém, dados os nomes e as datas. */
export function selecionarRotacao(arquivos: { nome: string; data: Date }[], agora: Date): string[] {
  const dia = (d: Date) => d.toISOString().slice(0, 10);
  const semanaIso = (d: Date): string => {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
    const primeira = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    primeira.setUTCDate(primeira.getUTCDate() - ((primeira.getUTCDay() + 6) % 7) + 3);
    const numero = 1 + Math.round((t.getTime() - primeira.getTime()) / (7 * 86_400_000));
    return `${t.getUTCFullYear()}-W${String(numero).padStart(2, "0")}`;
  };

  const ordenados = [...arquivos].sort((a, b) => b.data.getTime() - a.data.getTime());
  const manter = new Set<string>();

  // o mais novo de cada um dos 7 últimos dias com backup
  const diasComBackup = [...new Set(ordenados.map((a) => dia(a.data)))].slice(0, 7);
  for (const d of diasComBackup) {
    const maisNovo = ordenados.find((a) => dia(a.data) === d);
    if (maisNovo) manter.add(maisNovo.nome);
  }

  // o mais novo de cada uma das 4 semanas ISO anteriores à semana de `agora`
  const semanaAtual = semanaIso(agora);
  const semanas = [...new Set(ordenados.map((a) => semanaIso(a.data)).filter((s) => s < semanaAtual))].sort().reverse().slice(0, 4);
  for (const s of semanas) {
    const maisNovo = ordenados.find((a) => semanaIso(a.data) === s);
    if (maisNovo) manter.add(maisNovo.nome);
  }

  return [...manter];
}

/** Apaga da pasta de backup o que `selecionarRotacao` não mantém; devolve os apagados. */
export async function rotacionar(agora: Date = new Date()): Promise<string[]> {
  const pasta = PASTA_BACKUP();
  const nomes = await nomesDeBackup();
  const arquivos: { nome: string; data: Date }[] = [];
  for (const nome of nomes) {
    const data = dataDoNome(nome);
    if (data) arquivos.push({ nome, data });
  }
  const manter = new Set(selecionarRotacao(arquivos, agora));
  const apagados: string[] = [];
  for (const a of arquivos) {
    if (manter.has(a.nome)) continue;
    await rm(path.join(pasta, a.nome), { force: true });
    apagados.push(a.nome);
  }
  return apagados;
}

/** Uso interno do cartão de Configurações: tamanho do último backup, se existir. */
export async function tamanhoDe(arquivo: string): Promise<number | null> {
  try {
    return (await stat(arquivo)).size;
  } catch {
    return null;
  }
}
