// Importação de faturas por CSV [V07]. Cada linha do arquivo é uma linha de fatura; linhas com o
// mesmo número formam uma fatura só (linha sem número vira uma fatura própria). Contato procurado
// pelo nome ou pelo CPF/CNPJ e criado se não existir (a prévia mostra quais são novos); nome com
// homônimo pede o CPF/CNPJ.
// Genérico pelo tipo de documento: a spec 07 reaproveita para contas a pagar.
import { prisma, type Tx } from "@/lib/db";
import type { CampoCsv } from "@/lib/importar/csv";
import type { ConfigImportacao } from "@/lib/importar/servidor";
import { registrar } from "@/lib/auditoria";
import { usuarioAtual } from "@/lib/contexto";
import { saveDocument, DOC_META } from "@/lib/servicos/documentos";
import type { DocType } from "@/lib/contabil/status";
import { addDays } from "@/lib/contabil/datas";
import { LIMITES } from "@/lib/limites";

export interface LinhaFatura {
  numero: string;
  contato: string;
  emissao: Date;
  vencimento: Date | null;
  referencia: string;
  item: string;
  descricao: string;
  quantidade: number | null;
  preco: number | null;
  desconto: number | null;
  conta: string;
  aliquota: string;
  rastreio1: string;
  rastreio2: string;
  moeda: string;
  /** Preenchido na validação: o contato ainda não existe e será criado. */
  contatoNovo: boolean;
}

export const CAMPOS_FATURA: CampoCsv[] = [
  { chave: "numero", apelidos: ["número", "fatura"], limite: LIMITES.referencia },
  { chave: "contato", apelidos: ["cliente", "cpf/cnpj"], obrigatorio: true, limite: LIMITES.nome },
  { chave: "emissao", apelidos: ["emissão", "data"], obrigatorio: true, tipo: "data" },
  { chave: "vencimento", tipo: "data" },
  { chave: "referencia", apelidos: ["referência"], limite: LIMITES.referencia },
  { chave: "item", apelidos: ["código", "codigo", "produto"], limite: LIMITES.nome },
  { chave: "descricao", apelidos: ["descrição"], limite: LIMITES.descricao },
  { chave: "quantidade", apelidos: ["qtd"], tipo: "numero" },
  { chave: "preco", apelidos: ["preço", "valor unitário"], tipo: "dinheiro" },
  { chave: "desconto", apelidos: ["desconto %"], tipo: "numero" },
  { chave: "conta", apelidos: ["conta contábil"], limite: LIMITES.nome },
  { chave: "aliquota", apelidos: ["alíquota", "imposto"], limite: LIMITES.nome },
  { chave: "rastreio1", apelidos: ["rastreio 1"], limite: LIMITES.nome },
  { chave: "rastreio2", apelidos: ["rastreio 2"], limite: LIMITES.nome },
  { chave: "moeda", limite: LIMITES.codigo },
  // Não vem do arquivo: a validação marca os contatos que serão criados (aparece na prévia).
  { chave: "contatoNovo", tipo: "booleano" },
];

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const digitos = (s: string) => s.replace(/\D/g, "");
const ehDocumento = (s: string) => /^[\d.\-/\s]+$/.test(s) && [11, 14].includes(digitos(s).length);

/** Campos do cabeçalho da fatura que todas as linhas do mesmo número repetem (moeda vazia é BRL). */
const CABECALHO: [keyof LinhaFatura, string, (l: LinhaFatura) => unknown][] = [
  ["emissao", "emissão", (l) => l.emissao.getTime()],
  ["vencimento", "vencimento", (l) => l.vencimento?.getTime() ?? null],
  ["moeda", "moeda", (l) => (l.moeda || "BRL").toUpperCase()],
  ["referencia", "referência", (l) => l.referencia.trim()],
];

/** Agrupa as linhas por número; linha sem número é uma fatura sozinha. Mantém a ordem do arquivo. */
export function agruparFaturas<T extends { numero?: string | null }>(linhas: T[]): T[][] {
  const grupos = new Map<string, T[]>();
  linhas.forEach((l, i) => {
    const chave = l.numero?.trim() ? `n:${l.numero.trim()}` : `l:${i}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), l]);
  });
  return [...grupos.values()];
}

/**
 * Configuração do importador com os cadastros já lidos (a validação de cada linha é síncrona).
 * `status` vem do passo de confirmação: rascunho ou aprovada.
 */
export async function configImportacaoFaturas(status: "DRAFT" | "AUTHORISED", type: DocType = "INVOICE"): Promise<ConfigImportacao<LinhaFatura>> {
  const meta = DOC_META[type];
  const [contatos, itens, contas, aliquotas, categorias, moedas, existentes, empresa] = await Promise.all([
    prisma.contact.findMany({ where: { archived: false }, select: { id: true, name: true, document: true, paymentTerms: true } }),
    prisma.item.findMany({ where: { active: true } }),
    prisma.account.findMany({ where: { archived: false }, select: { id: true, code: true } }),
    prisma.taxRate.findMany({ where: { archived: false, kind: { in: ["EXEMPT", meta.isSale ? "SALES" : "PURCHASES"] } }, select: { id: true, name: true } }),
    prisma.trackingCategory.findMany({ where: { active: true, position: { in: [1, 2] } }, include: { options: { where: { active: true } } } }),
    prisma.currency.findMany({ where: { enabled: true }, select: { code: true } }),
    prisma.document.findMany({ where: { type }, select: { number: true } }),
    prisma.company.findFirst(),
  ]);
  const porNome = new Map<string, typeof contatos>();
  for (const c of contatos) porNome.set(norm(c.name), [...(porNome.get(norm(c.name)) ?? []), c]);
  const porDoc = new Map(contatos.filter((c) => digitos(c.document)).map((c) => [digitos(c.document), c]));
  /** Homônimos do nome da coluna contato (0 quando a coluna traz CPF/CNPJ). */
  const homonimos = (s: string) => (ehDocumento(s) ? 0 : (porNome.get(norm(s))?.length ?? 0));
  /** Pelo CPF/CNPJ; pelo nome só quando um contato tem esse nome. */
  const acharContato = (s: string) => (ehDocumento(s) ? porDoc.get(digitos(s)) : homonimos(s) === 1 ? porNome.get(norm(s))![0] : undefined);
  const item = new Map(itens.map((i) => [norm(i.code), i]));
  const conta = new Map(contas.map((a) => [a.code, a.id]));
  const aliquota = new Map(aliquotas.map((a) => [norm(a.name), a.id]));
  const opcao = (pos: number, nome: string) => categorias.find((c) => c.position === pos)?.options.find((o) => norm(o.name) === norm(nome))?.id;
  const numeros = new Set(existentes.map((d) => d.number));

  return {
    campos: CAMPOS_FATURA,
    validar(l, _linha, anteriores) {
      const erros: { campo: string; mensagem: string }[] = [];
      const e = (campo: string, mensagem: string) => erros.push({ campo, mensagem });
      const c = acharContato(l.contato);
      l.contatoNovo = !c;
      if (!c && ehDocumento(l.contato)) e("contato", `Nenhum contato com o CPF/CNPJ ${l.contato}.`);
      const n = homonimos(l.contato);
      if (n > 1) e("contato", `Há ${n} contatos com o nome "${l.contato.trim()}": use o CPF/CNPJ na coluna contato.`);
      if (l.numero && numeros.has(l.numero)) e("numero", `Já existe a ${meta.label.toLowerCase()} ${l.numero}.`);
      const mesma = l.numero ? anteriores.find((a) => a.numero === l.numero) : undefined;
      if (mesma && norm(mesma.contato) !== norm(l.contato)) e("contato", `As linhas de ${l.numero} têm contatos diferentes.`);
      // A fatura usa o cabeçalho da primeira linha: as outras do mesmo número não podem divergir.
      if (mesma)
        for (const [campo, rotulo, valor] of CABECALHO) if (valor(mesma) !== valor(l)) e(campo, `As linhas de ${l.numero} têm ${rotulo} diferente.`);
      const it = l.item ? item.get(norm(l.item)) : undefined;
      if (l.item && !it) e("item", `Produto ${l.item} não encontrado.`);
      if (!l.descricao && it) l.descricao = it.description || it.name;
      if (!l.descricao) e("descricao", "Informe a descrição ou o produto.");
      if (l.preco === null) l.preco = it ? ((meta.isSale ? it.salePrice : it.costPrice) ?? null) : null;
      if (l.preco === null) e("preco", "Informe o preço.");
      if (l.quantidade === null) l.quantidade = 1;
      if (l.quantidade <= 0) e("quantidade", "Quantidade deve ser maior que zero.");
      if (l.conta && !conta.has(l.conta)) e("conta", `Conta ${l.conta} não encontrada.`);
      if (l.aliquota && !aliquota.has(norm(l.aliquota))) e("aliquota", `Alíquota "${l.aliquota}" não encontrada.`);
      if (l.rastreio1 && !opcao(1, l.rastreio1)) e("rastreio1", `Opção "${l.rastreio1}" não encontrada.`);
      if (l.rastreio2 && !opcao(2, l.rastreio2)) e("rastreio2", `Opção "${l.rastreio2}" não encontrada.`);
      if (l.moeda && !moedas.some((m) => m.code === l.moeda.toUpperCase())) e("moeda", `Moeda ${l.moeda} não habilitada.`);
      if (l.vencimento && l.vencimento < l.emissao) e("vencimento", "O vencimento não pode ser anterior à emissão.");
      return erros;
    },
    async gravar(tx: Tx, linhas: LinhaFatura[]) {
      const userName = usuarioAtual().userName;
      const criados = new Map<string, string>();
      const prazo = (nome: string) => acharContato(nome)?.paymentTerms ?? empresa?.invoiceTerms ?? 15;
      const contatoDe = async (nome: string) => {
        const c = acharContato(nome);
        if (c) return c.id;
        const chave = norm(nome);
        if (!criados.has(chave)) {
          const novo = await tx.contact.create({ data: { name: nome.trim(), isCustomer: meta.isSale, isSupplier: !meta.isSale } });
          await registrar(tx, { entity: "Contact", entityId: novo.id, action: "CREATE", after: novo, summary: "Criado na importação de documentos" });
          criados.set(chave, novo.id);
        }
        return criados.get(chave)!;
      };
      const grupos = agruparFaturas(linhas);
      for (const g of grupos) {
        const [h] = g;
        await saveDocument(
          {
            type,
            number: h.numero || null,
            contactId: await contatoDe(h.contato),
            issueDate: h.emissao,
            dueDate: h.vencimento ?? (type === "PURCHASE_ORDER" ? null : addDays(h.emissao, prazo(h.contato))),
            reference: h.referencia,
            taxMode: (empresa?.defaultTaxMode ?? "EXCLUSIVE") as "EXCLUSIVE" | "INCLUSIVE" | "NONE",
            currency: (h.moeda || "BRL").toUpperCase(),
            lines: g.map((l) => {
              const it = l.item ? item.get(norm(l.item)) : undefined;
              return {
                itemId: it?.id ?? null,
                description: l.descricao,
                quantity: l.quantidade ?? 1,
                unitPrice: l.preco ?? 0,
                discountPct: l.desconto ?? 0,
                accountId: (l.conta ? conta.get(l.conta) : null) ?? (meta.isSale ? it?.salesAccountId : it?.purchaseAccountId) ?? null,
                taxRateId: l.aliquota ? aliquota.get(norm(l.aliquota)) : null,
                tracking1Id: l.rastreio1 ? opcao(1, l.rastreio1) : null,
                tracking2Id: l.rastreio2 ? opcao(2, l.rastreio2) : null,
              };
            }),
          },
          status === "AUTHORISED" ? "approve" : "draft",
          userName,
          tx,
        );
      }
      return `${grupos.length} ${meta.label.toLowerCase()}(s) importada(s), ${criados.size} contato(s) criado(s).`;
    },
  };
}
