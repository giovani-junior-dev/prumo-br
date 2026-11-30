// Limites de tamanho das entradas (spec 14, R38). Uma tabela só para o servidor (zod, conferirLimites
// nas actions, importação CSV) e para as telas (maxLength de Input e Textarea). Não é defesa de SQL
// injection (o Prisma parametriza tudo): protege o armazenamento, os layouts que consomem o dado (PDF,
// CNAB de posição fixa, BR Code do Pix) e a senha, de que o bcrypt só usa os primeiros 72 bytes.
// Sem dependência de Node: as telas importam este arquivo.
import { z } from "zod";
import { SENHA_MINIMA } from "@/lib/senha";
import { senhaFraca } from "@/lib/forca-senha";

/** Tamanho máximo em caracteres (senha: bytes UTF-8). A justificativa de cada valor está na rubrica da frente F. */
export const LIMITES = {
  nome: 120, // pessoa, razão social, item, conta, projeto; o PDF corta com reticências, o CNAB em 30/40
  nomeCurto: 60, // grupo, categoria, visão, tema
  nomeNFe: 60, // xNome do emitente na NF-e (XSD: 2 a 60)
  nomeLink: 40, // link de consulta do contato (botão na ficha)
  nomeRastreio: 40, // categoria e opção de rastreio (coluna estreita nos relatórios)
  assunto: 200, // assunto de e-mail, título
  email: 254, // RFC 5321
  listaEmails: 2000, // destinatários separados por vírgula
  telefone: 30,
  documento: 18, // CPF/CNPJ com máscara: 00.000.000/0000-00
  codigo: 30, // código de item, de conta, carteira
  codigoBanco: 3, // código de compensação (001, 341)
  agencia: 10, // agência com dígito
  contaBancaria: 20, // conta com dígito
  prefixo: 6, // prefixo da numeração (FAT, ORC…)
  moeda: 3, // código ISO da moeda
  valor: 20, // valor digitado (999.999.999.999,99)
  horas: 8, // apontamento digitado ("1:30", "1,5")
  nomeArquivo: 200, // nome de arquivo guardado (retorno de cobrança)
  referencia: 60, // referência, número do documento, série (o CNAB usa até 20 do "seu número")
  convenio: 20, // CNAB 240: convênio e código da empresa (alfa 20)
  descricao: 500, // descrição de linha, histórico, motivo
  motivoAjuste: 200, // motivo do ajuste de estoque
  observacao: 5000, // nota, termos, corpo de e-mail; teto de campo sem limite próprio
  notaRelatorio: 2000, // nota do usuário no relatório
  temaTermos: 2000, // termos do tema no PDF
  temaPagamento: 1000, // dados de pagamento do tema no PDF
  temaRodape: 500, // rodapé do tema no PDF
  instrucoesBoleto: 400, // ficha de compensação: 4 linhas de instruções
  endereco: 200, // logradouro, número e complemento
  cidade: 60,
  uf: 2,
  cep: 10,
  url: 2048,
  chavePix: 77, // a maior chave do DICT é o e-mail, com 77
  pixNome: 25, // BR Code, campo 59
  pixCidade: 15, // BR Code, campo 60
  senha: 72, // bytes UTF-8: o bcrypt ignora o que passa disso
  senhaLogin: 256, // entrar aceita senha gravada antes do limite de 72 bytes (o bcrypt compara os 72 primeiros)
  fitId: 255, // OFX: FITID é A-255
  token: 128,
  busca: 200,
  queryVisao: 2000, // filtros da visão salva: a query string inteira da lista
  id: 64, // cuid tem 25; folga para "tipo:id"
  linhasDocumento: 1000, // linhas de um documento (editor e API): a NF-e tem até 990 itens, mais as linhas de crédito
  lista: 100_000, // ids separados por vírgula ou repetidos
  json: 1_000_000, // payload do editor (as linhas são conferidas uma a uma pelo zod)
  corpoApi: 1_000_000, // bytes do corpo de uma chamada à API v1
  csv: 5 * 1024 * 1024, // texto colado no importador (o arquivo tem o mesmo teto)
} as const;

export type TipoLimite = keyof typeof LIMITES;

export const passouDoLimite = (rotulo: string, n: number) => `${rotulo}: no máximo ${n} caracteres.`;

/** Argumentos de `.max()` do zod: `z.string().max(...lim("nome", "Nome"))`. */
export const lim = (tipo: TipoLimite, rotulo: string) => [LIMITES[tipo], passouDoLimite(rotulo, LIMITES[tipo])] as const;

export const bytesUtf8 = (s: string) => new TextEncoder().encode(s).length;

const SENHA_LONGA = `A senha pode ter no máximo ${LIMITES.senha} bytes (letra acentuada conta 2, emoji conta 4). Use uma senha mais curta.`;

/** Senha nova (cadastro, troca e redefinição): recusada, não cortada, acima de 72 bytes UTF-8, e sem as regras de senha fraca (regras 1 a 3, sem contexto). */
export const senha = () =>
  z
    .string()
    .min(SENHA_MINIMA, `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`)
    .max(LIMITES.senha, SENHA_LONGA)
    .refine((s) => bytesUtf8(s) <= LIMITES.senha, SENHA_LONGA)
    .superRefine((s, ctx) => {
      if (s.length < SENHA_MINIMA || bytesUtf8(s) > LIMITES.senha) return; // as regras de tamanho já recusaram
      const msg = senhaFraca(s);
      if (msg) ctx.addIssue({ code: z.ZodIssueCode.custom, message: msg });
    });

/** Campo do FormData → tipo de limite e rótulo da mensagem. Campo `...Id` é id; o que não está aqui fica com o teto de observação. */
const CAMPOS: Record<string, readonly [TipoLimite, string]> = {
  name: ["nome", "Nome"],
  nome: ["nome", "Nome"],
  legalName: ["nome", "Razão social"],
  payee: ["nome", "Favorecido"],
  bankName: ["nome", "Banco"],
  personFirstName: ["nome", "Nome"],
  personLastName: ["nome", "Sobrenome"],
  billingAttn: ["nome", "A/C"],
  deliveryAttn: ["nome", "A/C"],
  title: ["assunto", "Título"],
  subject: ["assunto", "Assunto"],
  novoGrupo: ["nomeCurto", "Grupo"],
  email: ["email", "E-mail"],
  emailFrom: ["email", "E-mail do remetente"],
  emailReplyTo: ["email", "E-mail de resposta"],
  to: ["listaEmails", "Para"],
  cc: ["listaEmails", "Cópia"],
  destinatarios: ["listaEmails", "Destinatários"],
  phone: ["telefone", "Telefone"],
  mobile: ["telefone", "Celular"],
  fax: ["telefone", "Fax"],
  document: ["documento", "CPF/CNPJ"],
  cnpj: ["documento", "CNPJ"],
  code: ["codigo", "Código"],
  bankCode: ["codigoBanco", "Código do banco"],
  agency: ["codigo", "Agência"],
  bankAgency: ["agencia", "Agência"],
  bankAccount: ["contaBancaria", "Conta"],
  carteira: ["codigo", "Carteira"],
  variacao: ["codigo", "Variação"],
  symbol: ["codigo", "Símbolo"],
  reference: ["referencia", "Referência"],
  number: ["referencia", "Número"],
  serial: ["referencia", "Número de série"],
  convenio: ["convenio", "Convênio"],
  cnabAgreement: ["convenio", "Convênio CNAB"],
  cnabCompanyCode: ["convenio", "Código da empresa no banco"],
  description: ["descricao", "Descrição"],
  descricao: ["descricao", "Descrição"],
  narration: ["descricao", "Histórico"],
  lineDesc: ["descricao", "Descrição da linha"],
  reason: ["descricao", "Motivo"],
  motivo: ["descricao", "Motivo"],
  text: ["observacao", "Texto"],
  body: ["observacao", "Texto do e-mail"],
  comment: ["observacao", "Comentário"],
  terms: ["observacao", "Termos"],
  footer: ["observacao", "Rodapé"],
  paymentInfo: ["observacao", "Dados de pagamento"],
  instrucoes: ["instrucoesBoleto", "Instruções"],
  emailSignature: ["observacao", "Assinatura do e-mail"],
  address: ["endereco", "Endereço"],
  billingStreet: ["endereco", "Endereço de cobrança"],
  deliveryStreet: ["endereco", "Endereço de entrega"],
  city: ["cidade", "Cidade"],
  billingCity: ["cidade", "Cidade de cobrança"],
  deliveryCity: ["cidade", "Cidade de entrega"],
  state: ["uf", "UF"],
  billingState: ["uf", "UF de cobrança"],
  deliveryState: ["uf", "UF de entrega"],
  zip: ["cep", "CEP"],
  billingZip: ["cep", "CEP de cobrança"],
  deliveryZip: ["cep", "CEP de entrega"],
  url: ["url", "Endereço (URL)"],
  urlTemplate: ["url", "Modelo do link"],
  website: ["url", "Site"],
  params: ["lista", "Filtros do relatório"],
  pixKey: ["chavePix", "Chave Pix"],
  pixName: ["pixNome", "Nome no Pix"],
  pixCity: ["pixCidade", "Cidade no Pix"],
  password: ["senhaLogin", "Senha"],
  confirm: ["senhaLogin", "Confirmação da senha"],
  current: ["senhaLogin", "Senha atual"],
  token: ["token", "Token"],
  query: ["queryVisao", "Filtros da visão"],
  q: ["busca", "Busca"],
  id: ["id", "Identificador"],
  ids: ["lista", "Seleção"],
  contas: ["lista", "Contas"],
  members: ["lista", "Equipe"],
  usuarios: ["lista", "Usuários"],
  itens: ["lista", "Itens"],
  apontamento: ["lista", "Apontamentos"],
  tarefa: ["lista", "Tarefas"],
  tarefaFixa: ["lista", "Tarefas"],
  despesa: ["lista", "Despesas"],
  colunas: ["lista", "Colunas"],
  metricas: ["lista", "Métricas"],
  watchlist: ["lista", "Contas acompanhadas"],
  eventos: ["lista", "Eventos"],
  payload: ["json", "Documento"],
  linhas: ["json", "Linhas"],
  grade: ["json", "Grade"],
  regra: ["json", "Regra"],
  layout: ["json", "Layout"],
  texto: ["csv", "Texto"],
  csv: ["csv", "CSV"],
};

/** Texto composto pelo sistema (cópia, referência derivada, descrição montada) no limite do campo de destino. */
export const caber = (texto: string, limite: number) => (texto.length > limite ? `${texto.slice(0, limite - 1)}…` : texto);

/** Corpo da requisição lido até o teto em bytes; null quando passa (pelo Content-Length ou pelo que chegou). */
export async function lerCorpoComTeto(req: Request, teto: number): Promise<string | null> {
  const bytes = await lerBytesComTeto(req, teto);
  return bytes && new TextDecoder().decode(bytes);
}

/** O mesmo, em bytes (ex.: multipart do anexo, que vira FormData depois). */
export async function lerBytesComTeto(req: Request, teto: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > teto) return null;
  if (!req.body) return new Uint8Array(0);
  const leitor = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > teto) {
      await leitor.cancel();
      return null;
    }
    partes.push(value);
  }
  const tudo = new Uint8Array(total);
  let i = 0;
  for (const p of partes) {
    tudo.set(p, i);
    i += p.byteLength;
  }
  return tudo;
}

/** Busca vinda da URL (?q=): nada é gravado, então corta no limite em vez de recusar. */
export const busca = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").trim().slice(0, LIMITES.busca);

/** Limite e rótulo do campo do formulário pelo nome (`name` do input). */
export function limiteDoCampo(nome: string): { limite: number; rotulo: string } {
  const c = CAMPOS[nome];
  if (c) return { limite: LIMITES[c[0]], rotulo: c[1] };
  if (/Id$/.test(nome)) return { limite: LIMITES.id, rotulo: "Identificador" };
  if (/^c_.+_[0-6]$/.test(nome)) return { limite: LIMITES.horas, rotulo: "Horas" }; // planilha semanal de horas
  return { limite: LIMITES.observacao, rotulo: `Campo "${nome}"` };
}

/** Recusa o FormData que tenha algum texto acima do limite do campo (arquivo fica de fora: tem teto próprio). */
export function conferirLimites(fd: FormData): void {
  for (const [nome, valor] of fd.entries()) {
    if (typeof valor !== "string" || nome.startsWith("$")) continue;
    const { limite, rotulo } = limiteDoCampo(nome);
    if (valor.length > limite) throw new Error(passouDoLimite(rotulo, limite));
  }
}
