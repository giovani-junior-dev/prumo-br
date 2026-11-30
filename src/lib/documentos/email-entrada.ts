// Entrada de documentos por e-mail (spec 08): transforma a mensagem já lida em arquivos da caixa.
// Funções puras; a leitura da caixa IMAP fica em src/lib/servicos/email-entrada.ts.
import { LIMITE_ANEXO, TIPOS_ANEXO, sanitizarNome } from "@/lib/anexos";
import { LIMITES } from "@/lib/limites";

export interface MensagemRecebida {
  de: string;
  assunto: string;
  anexos: { nome: string; bytes: Uint8Array }[];
}

export interface ArquivoDaMensagem {
  nome: string;
  bytes: Uint8Array;
  descricao: string;
}

const extensao = (nome: string) => (nome.includes(".") ? nome.split(".").pop()!.toLowerCase() : "");

export interface Ignorado {
  nome: string;
  motivo: string;
}

/** Por que a caixa recusa o anexo, ou null se aceita. O tipo é conferido no nome já sanitizado, como na gravação. */
export function motivoRecusa(nome: string, tamanho: number): string | null {
  if (tamanho <= 0) return "vazio";
  if (tamanho > LIMITE_ANEXO) return "maior que 10 MB";
  if (!TIPOS_ANEXO[extensao(sanitizarNome(nome))]) return "tipo não aceito";
  return null;
}

const cortar = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Anexos aceitos pela caixa (tipo permitido, não vazio, até 10 MB), com remetente e assunto na descrição.
 * `ignorados` são os nomes; `motivos`, os mesmos com o motivo, para o log da rotina.
 */
export function mensagemParaAnexos(m: MensagemRecebida): { arquivos: ArquivoDaMensagem[]; ignorados: string[]; motivos: Ignorado[] } {
  // Spec 14 (F7): o e-mail já chegou e não dá para recusar; remetente e assunto longos são cortados com "…".
  const descricao = `De: ${cortar(m.de.trim(), LIMITES.email) || "(sem remetente)"} · Assunto: ${cortar(m.assunto.trim(), LIMITES.assunto) || "(sem assunto)"}`;
  const arquivos: ArquivoDaMensagem[] = [];
  const motivos: Ignorado[] = [];
  for (const a of m.anexos) {
    const motivo = motivoRecusa(a.nome, a.bytes.byteLength);
    if (motivo) motivos.push({ nome: a.nome, motivo });
    else arquivos.push({ nome: a.nome, bytes: a.bytes, descricao });
  }
  return { arquivos, ignorados: motivos.map((x) => x.nome), motivos };
}

/** Nó da estrutura MIME como o IMAP devolve (BODYSTRUCTURE). */
export interface NoMime {
  part?: string;
  type?: string;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  childNodes?: NoMime[];
  /** Tamanho da parte como está na mensagem (codificada). */
  size?: number;
  encoding?: string;
}

/** Partes que são anexo: disposition "attachment", ou sem disposition, com nome e fora de text/*. Inline fica de fora. */
export function partesAnexo(no: NoMime): { part: string; nome: string }[] {
  if (no.childNodes?.length) return no.childNodes.flatMap(partesAnexo);
  const nome = no.dispositionParameters?.filename || no.parameters?.name || "";
  const disp = (no.disposition ?? "").toLowerCase();
  const anexo = disp === "attachment" || (!disp && Boolean(nome) && !(no.type ?? "").startsWith("text/"));
  return anexo && no.part ? [{ part: no.part, nome: nome || `anexo-${no.part}` }] : [];
}

/**
 * Menor tamanho possível do arquivo depois de decodificado, para pular sem baixar só o que com certeza
 * passa do limite: base64 com quebra a cada 76 caracteres; quoted-printable no pior caso (=XX, 3 por
 * byte); outras codificações (7bit, 8bit, binary) sem mudança.
 */
export function tamanhoMinimo(no: Pick<NoMime, "size" | "encoding">): number {
  const size = no.size ?? 0;
  const encoding = (no.encoding ?? "").toLowerCase();
  if (encoding === "base64") return Math.floor((size * 57) / 78) - 3;
  if (encoding === "quoted-printable") return Math.floor(size / 3);
  return size;
}

/** Partes de anexo com o tamanho mínimo decodificado, para pular o que passa de 10 MB sem baixar. */
export function partesAnexoDetalhadas(no: NoMime): { part: string; nome: string; tamanho: number }[] {
  if (no.childNodes?.length) return no.childNodes.flatMap(partesAnexoDetalhadas);
  return partesAnexo(no).map((p) => ({ ...p, tamanho: tamanhoMinimo(no) }));
}
