// Esquema de importação e exportação de contatos (CSV). Os mesmos nomes de coluna servem para os dois
// lados: o arquivo exportado pode voltar pelo importador. Contato com o mesmo CPF/CNPJ (ou, sem
// documento, o mesmo nome) é atualizado, não duplicado. Achado só pelo nome, o documento, o banco e o
// Pix não mudam (spec 14, R17): um homônimo não pode receber os dados de pagamento de outro.
// Nome com mais de um contato pede o CPF/CNPJ na linha.
import type { Contact } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import type { CampoCsv } from "@/lib/importar/csv";
import type { ConfigImportacao } from "@/lib/importar/servidor";
import { documentoLimpo, normalizarChavePix, tipoDocumento, validarChavePix } from "@/lib/contabil/contatos";
import { toCsv } from "@/lib/exportar";
import { emailValido } from "@/lib/email/endereco";
import { consultarContatos, garantirGrupo } from "./contatos";
import { LIMITES } from "@/lib/limites";

export interface LinhaImportContato {
  nome: string;
  tipo: string;
  documento: string;
  email: string;
  telefone: string;
  celular: string;
  cobranca_endereco: string;
  cobranca_cidade: string;
  cobranca_uf: string;
  cobranca_cep: string;
  entrega_endereco: string;
  entrega_cidade: string;
  entrega_uf: string;
  entrega_cep: string;
  prazo: number | null;
  limite_credito: number | null;
  grupo: string;
  banco: string;
  agencia: string;
  conta: string;
  tipo_conta: string;
  tipo_pix: string;
  chave_pix: string;
}

const CAMPOS: (CampoCsv & { rotulo: string })[] = [
  { chave: "nome", rotulo: "Nome", apelidos: ["razão social", "razao social", "contato"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "tipo", rotulo: "Tipo (cliente, fornecedor ou ambos)", limite: LIMITES.nome },
  { chave: "documento", rotulo: "CPF/CNPJ", apelidos: ["cpf/cnpj", "cpf", "cnpj"], limite: LIMITES.documento },
  { chave: "email", rotulo: "E-mail", apelidos: ["e-mail"], limite: LIMITES.email },
  { chave: "telefone", rotulo: "Telefone", apelidos: ["fone"], limite: LIMITES.telefone },
  { chave: "celular", rotulo: "Celular", limite: LIMITES.telefone },
  { chave: "cobranca_endereco", rotulo: "Endereço de cobrança", apelidos: ["endereço", "endereco"], limite: LIMITES.endereco },
  { chave: "cobranca_cidade", rotulo: "Cidade de cobrança", apelidos: ["cidade"], limite: LIMITES.cidade },
  { chave: "cobranca_uf", rotulo: "UF de cobrança", apelidos: ["uf", "estado"], limite: LIMITES.uf },
  { chave: "cobranca_cep", rotulo: "CEP de cobrança", apelidos: ["cep"], limite: LIMITES.cep },
  { chave: "entrega_endereco", rotulo: "Endereço de entrega", limite: LIMITES.endereco },
  { chave: "entrega_cidade", rotulo: "Cidade de entrega", limite: LIMITES.cidade },
  { chave: "entrega_uf", rotulo: "UF de entrega", limite: LIMITES.uf },
  { chave: "entrega_cep", rotulo: "CEP de entrega", limite: LIMITES.cep },
  { chave: "prazo", rotulo: "Prazo (dias)", apelidos: ["prazo de pagamento"], tipo: "numero" },
  { chave: "limite_credito", rotulo: "Limite de crédito", apelidos: ["limite de crédito", "limite"], tipo: "dinheiro" },
  { chave: "grupo", rotulo: "Grupo", limite: LIMITES.nomeCurto },
  { chave: "banco", rotulo: "Banco (código)", apelidos: ["código do banco", "codigo do banco"], limite: LIMITES.codigoBanco },
  { chave: "agencia", rotulo: "Agência", apelidos: ["agência"], limite: LIMITES.agencia },
  { chave: "conta", rotulo: "Conta", limite: LIMITES.contaBancaria },
  { chave: "tipo_conta", rotulo: "Tipo de conta (CC ou CP)", limite: LIMITES.codigo },
  { chave: "tipo_pix", rotulo: "Tipo da chave Pix", limite: LIMITES.nome },
  { chave: "chave_pix", rotulo: "Chave Pix", apelidos: ["pix"], limite: LIMITES.chavePix },
];

/** Colunas do CSV de contatos; o rótulo mostrado na tela também é aceito como nome de coluna. */
export const CAMPOS_CONTATO = CAMPOS.map((c) => ({ ...c, apelidos: [...(c.apelidos ?? []), c.rotulo] }));

const TIPO_CONTATO: Record<string, { isCustomer: boolean; isSupplier: boolean }> = {
  cliente: { isCustomer: true, isSupplier: false },
  fornecedor: { isCustomer: false, isSupplier: true },
  ambos: { isCustomer: true, isSupplier: true },
};
const TIPO_PIX_CSV: Record<string, string> = { cpf: "CPF", cnpj: "CNPJ", email: "EMAIL", "e-mail": "EMAIL", telefone: "TELEFONE", celular: "TELEFONE", aleatoria: "ALEATORIA", "aleatória": "ALEATORIA", "chave aleatória": "ALEATORIA", "chave aleatoria": "ALEATORIA" };

/** Tipo de chave Pix do CSV (texto livre) → código gravado. */
export const tipoPixDoCsv = (s: string) => TIPO_PIX_CSV[s.trim().toLowerCase()] ?? s.trim().toUpperCase();

/** Código gravado → texto do CSV. */
export const tipoPixParaCsv: Record<string, string> = { CPF: "cpf", CNPJ: "cnpj", EMAIL: "email", TELEFONE: "telefone", ALEATORIA: "aleatoria" };

const nomeChave = (s: string) => s.trim().toLowerCase();

/** Regras de cada linha que não dependem do banco. */
export function validarLinhaContato(l: LinhaImportContato, anteriores: LinhaImportContato[]): { campo: string; mensagem: string }[] {
  const erros: { campo: string; mensagem: string }[] = [];
  if (l.nome.length < 2) erros.push({ campo: "nome", mensagem: "Nome muito curto." });
  if (l.tipo && !(l.tipo.trim().toLowerCase() in TIPO_CONTATO)) erros.push({ campo: "tipo", mensagem: "Use cliente, fornecedor ou ambos." });
  if (l.documento && !tipoDocumento(l.documento)) erros.push({ campo: "documento", mensagem: `CPF/CNPJ inválido: ${l.documento}.` });
  if (l.email && !emailValido(l.email)) erros.push({ campo: "email", mensagem: `E-mail inválido: ${l.email}.` });
  if (l.prazo !== null && (!Number.isInteger(l.prazo) || l.prazo < 0 || l.prazo > 365)) erros.push({ campo: "prazo", mensagem: "Prazo deve ser de 0 a 365 dias." });
  if (l.limite_credito !== null && l.limite_credito < 0) erros.push({ campo: "limite_credito", mensagem: "Limite de crédito não pode ser negativo." });
  for (const k of ["cobranca_uf", "entrega_uf"] as const) if (l[k] && !/^[A-Za-z]{2}$/.test(l[k])) erros.push({ campo: k, mensagem: "UF com 2 letras." });
  if (l.banco && !/^\d{3}$/.test(l.banco)) erros.push({ campo: "banco", mensagem: "Código do banco com 3 dígitos." });
  if (l.tipo_conta && !["CC", "CP"].includes(l.tipo_conta.toUpperCase())) erros.push({ campo: "tipo_conta", mensagem: "Tipo de conta: CC ou CP." });
  if (l.chave_pix || l.tipo_pix) {
    const e = validarChavePix(tipoPixDoCsv(l.tipo_pix), l.chave_pix);
    if (e) erros.push({ campo: "chave_pix", mensagem: e });
  }
  const doc = documentoLimpo(l.documento);
  const repetido = anteriores.some((a) => (doc && documentoLimpo(a.documento) === doc) || nomeChave(a.nome) === nomeChave(l.nome));
  if (repetido) erros.push({ campo: doc ? "documento" : "nome", mensagem: "Contato repetido no arquivo." });
  return erros;
}

type Existente = Pick<Contact, "id" | "name" | "document">;

/** Contato já cadastrado que a linha atualiza: mesmo CPF/CNPJ; sem esse documento, mesmo nome (`porNome`). */
export function contatoDaLinha<E extends Existente>(l: Pick<LinhaImportContato, "nome" | "documento">, existentes: E[]): { contato: E; porNome: boolean } | undefined {
  const doc = documentoLimpo(l.documento);
  const porDoc = doc ? existentes.find((c) => documentoLimpo(c.document) === doc) : undefined;
  if (porDoc) return { contato: porDoc, porNome: false };
  const porNome = existentes.find((c) => nomeChave(c.name) === nomeChave(l.nome));
  return porNome && { contato: porNome, porNome: true };
}

/**
 * Linha achada só pelo nome que não pode atualizar o cadastro: o CPF/CNPJ dela não é o do homônimo
 * (é outro contato com o mesmo nome) ou, sem CPF/CNPJ, há mais de um contato com esse nome.
 */
function conflitoDaLinha(l: LinhaImportContato, existentes: Existente[]): { campo: string; mensagem: string } | null {
  const v = contatoDaLinha(l, existentes);
  if (!v?.porNome) return null;
  const homonimos = existentes.filter((c) => nomeChave(c.name) === nomeChave(l.nome)).length;
  const comDocumento = !!documentoLimpo(l.documento);
  if (comDocumento && homonimos > 1)
    return { campo: "documento", mensagem: `O CPF/CNPJ ${l.documento.trim()} não confere com nenhum dos ${homonimos} contatos com o nome "${l.nome.trim()}". Confira o documento ou use outro nome.` };
  if (comDocumento && documentoLimpo(v.contato.document))
    return { campo: "documento", mensagem: `Já existe "${v.contato.name}" com outro CPF/CNPJ (${v.contato.document}). Confira o documento ou use outro nome.` };
  if (homonimos > 1) return { campo: "nome", mensagem: `Há ${homonimos} contatos com o nome "${l.nome.trim()}": informe o CPF/CNPJ para escolher qual atualizar.` };
  return null;
}

/** Documento, banco e Pix da linha, já como ficam no Contact (vazio fica de fora). */
function pagamentoDaLinha(l: Partial<Record<"documento" | "banco" | "agencia" | "conta" | "tipo_conta" | "tipo_pix" | "chave_pix", string>>) {
  const d: Record<string, string> = {};
  const texto = [["documento", "document"], ["banco", "bankCode"], ["agencia", "bankAgency"], ["conta", "bankAccount"]] as const;
  for (const [de, para] of texto) if (l[de]?.trim()) d[para] = l[de].trim();
  if (l.tipo_conta) d.bankAccountType = l.tipo_conta.toUpperCase();
  if (l.chave_pix) {
    d.pixKeyType = tipoPixDoCsv(l.tipo_pix ?? "");
    d.pixKey = normalizarChavePix(d.pixKeyType, l.chave_pix);
  }
  return d;
}

type Pagamento = Pick<Contact, "document" | "bankCode" | "bankAgency" | "bankAccount" | "bankAccountType" | "pixKeyType" | "pixKey">;

/** Campos de documento, banco e Pix que a linha mudaria no contato. */
export function mudancasDePagamento(l: Parameters<typeof pagamentoDaLinha>[0], atual: Pagamento): string[] {
  return Object.entries(pagamentoDaLinha(l))
    .filter(([k, v]) => (k === "document" ? documentoLimpo(v) !== documentoLimpo(atual.document) : v !== atual[k as keyof Pagamento]))
    .map(([k]) => k);
}

/** Aviso da prévia e do resultado: linha achada só pelo nome que mudaria documento, banco ou Pix. */
export const AVISO_PELO_NOME = "achado(s) só pelo nome: documento, banco e Pix ficam como estão";

/** Campos do Contact a partir da linha; vazio não apaga o que já existe. */
function dadosDaLinha(l: LinhaImportContato) {
  const d: Record<string, unknown> = { name: l.nome.trim(), ...pagamentoDaLinha(l) };
  const texto: [keyof LinhaImportContato, string][] = [
    ["email", "email"],
    ["telefone", "phone"],
    ["celular", "mobile"],
    ["cobranca_endereco", "billingStreet"],
    ["cobranca_cidade", "billingCity"],
    ["cobranca_cep", "billingZip"],
    ["entrega_endereco", "deliveryStreet"],
    ["entrega_cidade", "deliveryCity"],
    ["entrega_cep", "deliveryZip"],
  ];
  for (const [de, para] of texto) if (l[de]) d[para] = String(l[de]).trim();
  if (l.cobranca_uf) d.billingState = l.cobranca_uf.toUpperCase();
  if (l.entrega_uf) d.deliveryState = l.entrega_uf.toUpperCase();
  if (l.tipo) Object.assign(d, TIPO_CONTATO[l.tipo.trim().toLowerCase()]);
  if (l.prazo !== null) d.paymentTerms = l.prazo;
  if (l.limite_credito !== null) d.creditLimit = l.limite_credito;
  return d;
}

const contatosExistentes = (tx: Tx): Promise<Existente[]> => tx.contact.findMany({ select: { id: true, name: true, document: true } });

/** Configuração do importador genérico para contatos. Grava as linhas válidas e ignora as com erro. */
export async function configImportacaoContatos(): Promise<ConfigImportacao<LinhaImportContato>> {
  const cadastrados = await contatosExistentes(prisma);
  return {
    campos: CAMPOS_CONTATO,
    parcial: true,
    validar: (l, _linha, anteriores) => {
      const erros = validarLinhaContato(l, anteriores);
      const conflito = conflitoDaLinha(l, cadastrados);
      return conflito ? [...erros, conflito] : erros;
    },
    gravar: gravarContatos,
  };
}

async function gravarContatos(tx: Tx, linhas: LinhaImportContato[]) {
  const existentes = await contatosExistentes(tx);
  let novos = 0;
  let atualizados = 0;
  let soPeloNome = 0;
  for (const l of linhas) {
    const conflito = conflitoDaLinha(l, existentes);
    if (conflito) throw new Error(conflito.mensagem); // homônimo cadastrado entre a prévia e a confirmação
    const data = dadosDaLinha(l);
    if (l.grupo) data.groupId = (await garantirGrupo(tx, l.grupo)).id;
    const v = contatoDaLinha(l, existentes);
    if (v) {
      const atual = v.contato;
      const before = await tx.contact.findUniqueOrThrow({ where: { id: atual.id } });
      // Achado pelo nome (só muda maiúsculas ou espaços): mantém o nome já cadastrado.
      if (nomeChave(atual.name) === nomeChave(l.nome)) delete data.name;
      // Mesmo documento com outra pontuação: mantém como está.
      if (documentoLimpo(atual.document) === documentoLimpo(l.documento)) delete data.document;
      // Achado só pelo nome: documento, banco e Pix ficam como estão.
      if (v.porNome) {
        if (mudancasDePagamento(l, before).length) soPeloNome++;
        for (const k of Object.keys(pagamentoDaLinha(l))) delete data[k];
      }
      const after = await tx.contact.update({ where: { id: atual.id }, data });
      await registrar(tx, { entity: "Contact", entityId: after.id, action: "UPDATE", before, after, summary: "Atualizado pela importação" });
      atualizados++;
    } else {
      if (!l.tipo) data.isCustomer = true;
      const after = await tx.contact.create({ data: data as { name: string } });
      await registrar(tx, { entity: "Contact", entityId: after.id, action: "CREATE", after, summary: "Criado pela importação" });
      existentes.push({ id: after.id, name: after.name, document: after.document });
      novos++;
    }
  }
  const aviso = soPeloNome ? ` ${soPeloNome} ${AVISO_PELO_NOME}.` : "";
  return `${novos} contato(s) criado(s) e ${atualizados} atualizado(s).${aviso}`;
}

// ---------- Exportação ----------

type ContatoCsv = Contact & { contactGroup: { name: string } | null };

const tipoParaCsv = (c: Contact) => (c.isCustomer && c.isSupplier ? "ambos" : c.isSupplier ? "fornecedor" : "cliente");

/** Uma linha do CSV, na ordem de CAMPOS_CONTATO. */
function linhaCsv(c: ContatoCsv): (string | number | null)[] {
  return [
    c.name,
    tipoParaCsv(c),
    c.document,
    c.email,
    c.phone,
    c.mobile,
    c.billingStreet,
    c.billingCity,
    c.billingState,
    c.billingZip,
    c.deliveryStreet,
    c.deliveryCity,
    c.deliveryState,
    c.deliveryZip,
    c.paymentTerms === null ? "" : String(c.paymentTerms),
    c.creditLimit,
    c.contactGroup?.name ?? "",
    c.bankCode,
    c.bankAgency,
    c.bankAccount,
    c.bankAccountType,
    tipoPixParaCsv[c.pixKeyType] ?? "",
    c.pixKey,
  ];
}

/** CSV dos contatos da lista (aba, busca e filtros), com as mesmas colunas do importador. */
export async function csvContatos(sp: Record<string, string | undefined>): Promise<string> {
  const { contatos } = await consultarContatos(sp);
  return toCsv(
    CAMPOS.map((c) => c.chave),
    contatos.map(linhaCsv),
  );
}
