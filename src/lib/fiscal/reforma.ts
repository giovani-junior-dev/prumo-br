// Cálculo da reforma tributária por documento (fiscal-reforma): monta a operação a partir das
// linhas do documento, chama a calculadora oficial (regime regular ou Simples) e grava o
// resultado por linha e os totais no documento. Informativo: nunca muda subtotal, taxTotal,
// total nem amountDue.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/permissoes";
import { urlsCalculadora, versaoCalculadora, calcularRegular, calcularSimples, CalculadoraFora, type ItemOperacao, type Operacao, type Resultado } from "./calculadora";
import { nominaisDoAno, efetivasDoMes } from "./aliquotas";
import { ufDoMunicipio, municipioValido } from "./ibge";

export const TIPOS_REFORMA = ["INVOICE", "CREDIT_NOTE", "BILL"] as const;

const CALCULADOS = new Set(["CALCULADO", "CALCULO_SIMULADO"]);
const AVISO_FORA = "Tributos da reforma não calculados: a calculadora está fora do ar.";

export interface EstadoCalculadora {
  ativa: boolean;
  regime: "REGULAR" | "SIMPLES";
  url: string;
  versao: string | null;
  erro: string;
}

async function usuarioNome(): Promise<string> {
  try {
    return (await currentUser()).name;
  } catch {
    return "sistema";
  }
}

async function gravarNaoCalculado(documentId: string): Promise<{ estado: string; aviso: string }> {
  const nome = await usuarioNome();
  await prisma.$transaction([
    prisma.document.update({ where: { id: documentId }, data: { reformaEstado: "NAO_CALCULADO" } }),
    prisma.history.create({
      data: { documentId, userName: nome, action: "Tributos da reforma não calculados", detail: AVISO_FORA },
    }),
  ]);
  return { estado: "NAO_CALCULADO", aviso: AVISO_FORA };
}

/** Configuração atual da calculadora, para a tela "Reforma tributária". */
export async function estadoCalculadora(opts?: { fetch?: typeof fetch }): Promise<EstadoCalculadora> {
  const empresa = await prisma.company.findFirstOrThrow();
  const regime = empresa.reformaRegime === "SIMPLES" ? "SIMPLES" : "REGULAR";
  const urls = urlsCalculadora(empresa, process.env);
  const url = regime === "REGULAR" ? urls.regular : urls.simples;
  if (!url) return { ativa: false, regime, url: "", versao: null, erro: "" };
  try {
    return { ativa: true, regime, url, versao: await versaoCalculadora(url, regime, opts), erro: "" };
  } catch (e) {
    return { ativa: true, regime, url, versao: null, erro: (e as Error).message };
  }
}

export async function calcularDocumento(
  documentId: string,
  opts?: { fetch?: typeof fetch; agora?: Date },
): Promise<{ estado: string; aviso: string }> {
  const documento = await prisma.document.findUnique({
    where: { id: documentId },
    include: { contact: true, lines: { include: { item: true } } },
  });
  if (!documento || !(TIPOS_REFORMA as readonly string[]).includes(documento.type)) {
    throw new Error("Este tipo de documento não tem cálculo da reforma.");
  }
  const empresa = await prisma.company.findFirstOrThrow();
  if (!empresa.reformaAtiva) {
    throw new Error("O cálculo da reforma está desligado.");
  }
  const agora = opts?.agora ?? new Date();

  const codigoMunicipio = documento.contact.municipioIbge || empresa.municipioIbge;
  if (!municipioValido(codigoMunicipio)) {
    throw new Error("Informe o município IBGE da empresa ou do contato.");
  }
  const uf = ufDoMunicipio(codigoMunicipio)!;

  const classificadas: { lineId: string; op: ItemOperacao }[] = [];
  const semClassificacao: string[] = [];
  for (const linha of documento.lines) {
    const item = linha.item;
    if (item && item.cstIbsCbs && item.cClassTrib && (item.ncm || item.nbs)) {
      classificadas.push({
        lineId: linha.id,
        op: {
          numero: linha.position,
          ...(item.ncm ? { ncm: item.ncm } : {}),
          ...(item.nbs ? { nbs: item.nbs } : {}),
          cst: item.cstIbsCbs,
          cClassTrib: item.cClassTrib,
          baseCalculo:
            (documento.taxMode === "INCLUSIVE" ? linha.lineAmount - linha.taxAmount : linha.lineAmount) / 100,
          ...(empresa.reformaRegime === "SIMPLES" && item.cAtivSN ? { cAtivSN: item.cAtivSN } : {}),
        },
      });
    } else {
      semClassificacao.push(linha.id);
    }
  }

  const urls = urlsCalculadora(empresa, process.env);
  const base = empresa.reformaRegime === "SIMPLES" ? urls.simples : urls.regular;
  if (!base) {
    throw new Error("Informe a URL da calculadora em Configurações › Impostos › Reforma tributária.");
  }

  const data = documento.issueDate;
  const op: Operacao = {
    id: documento.id,
    data,
    municipio: Number(codigoMunicipio),
    uf,
    itens: classificadas.map((c) => c.op),
  };

  let resultado: Resultado;
  try {
    if (classificadas.length === 0) {
      // Nada vai para a calculadora: todas as linhas ficam SEM_CLASSIFICACAO e o documento vira PARCIAL.
      resultado = { itens: [], simulado: false, versao: "desconhecida" };
    } else if (empresa.reformaRegime === "SIMPLES") {
      if (classificadas.every((c) => Boolean(c.op.nbs) && !c.op.ncm)) {
        // Simples 1.0.2 não aceita tpDoc de serviço (NFS-e): marca NAO_CALCULADO com R2 sem chamar a calculadora.
        return await gravarNaoCalculado(documento.id);
      }
      const competencia = `${data.getUTCFullYear()}-${String(data.getUTCMonth() + 1).padStart(2, "0")}`;
      const efetivas = await efetivasDoMes(competencia);
      if (!efetivas) {
        throw new Error(`Cadastre as alíquotas efetivas do Simples de ${competencia}.`);
      }
      resultado = await calcularSimples(base, op, efetivas, opts);
    } else {
      let nominais: { cbs: number; ibsUf: number; ibsMun: number } | null = null;
      if (data.getUTCFullYear() >= 2027) {
        nominais = await nominaisDoAno(data.getUTCFullYear());
        if (!nominais) {
          throw new Error(`Cadastre as alíquotas nominais de ${data.getUTCFullYear()} em Configurações › Impostos › Reforma tributária.`);
        }
      }
      resultado = await calcularRegular(base, op, nominais, opts);
    }
  } catch (e) {
    if (e instanceof CalculadoraFora) {
      return await gravarNaoCalculado(documento.id);
    }
    throw e;
  }

  const regime = empresa.reformaRegime === "SIMPLES" ? "SIMPLES" : "REGULAR";
  let versao = resultado.versao;
  if (classificadas.length > 0 && versao === "desconhecida") {
    try {
      versao = await versaoCalculadora(base, regime, opts);
    } catch {
      versao = "desconhecida";
    }
  }

  const porNumero = new Map(resultado.itens.map((i) => [i.numero, i]));
  const fora = semClassificacao.length > 0 || resultado.itens.some((i) => !CALCULADOS.has(i.estado));
  const estadoDocumento = resultado.simulado ? "SIMULADO" : fora ? "PARCIAL" : "CALCULADO";
  const centavos = (v: number) => Math.round(v * 100);

  let vCBS = 0;
  let vIBS = 0;
  let vIS = 0;
  const linhasCalculadas: { lineId: string; dados: Prisma.DocumentLineUpdateInput }[] = [];
  for (const c of classificadas) {
    const item = porNumero.get(c.op.numero);
    const vItemCbs = centavos(item?.vCBS ?? 0);
    const vItemIbs = centavos(item?.vIBS ?? 0);
    const vItemIs = centavos(item?.vIS ?? 0);
    if (CALCULADOS.has(item?.estado ?? "")) {
      vCBS += vItemCbs;
      vIBS += vItemIbs;
      vIS += vItemIs;
    }
    linhasCalculadas.push({
      lineId: c.lineId,
      dados: {
        reformaEstado: item?.estado ?? "FALHA_TECNICA",
        reformaTrib: item?.tribCalc != null ? JSON.stringify(item.tribCalc) : "",
        reformaErro: item?.erro ?? "",
        vCBS: vItemCbs,
        vIBS: vItemIbs,
        vIS: vItemIs,
      },
    });
  }

  const nome = await usuarioNome();
  await prisma.$transaction([
    ...linhasCalculadas.map((l) =>
      prisma.documentLine.update({ where: { id: l.lineId }, data: l.dados }),
    ),
    ...semClassificacao.map((id) =>
      prisma.documentLine.update({
        where: { id },
        data: { reformaEstado: "SEM_CLASSIFICACAO", reformaTrib: "", reformaErro: "", vCBS: 0, vIBS: 0, vIS: 0 },
      }),
    ),
    prisma.document.update({
      where: { id: documento.id },
      data: {
        reformaEstado: estadoDocumento,
        reformaVersao: versao,
        reformaEm: agora,
        reformaCBS: vCBS,
        reformaIBS: vIBS,
        reformaIS: vIS,
      },
    }),
    prisma.history.create({
      data: {
        documentId: documento.id,
        userName: nome,
        action: "Tributos da reforma calculados",
        detail: `Estado ${estadoDocumento} · CBS ${(vCBS / 100).toFixed(2)} · IBS ${(vIBS / 100).toFixed(2)} · IS ${(vIS / 100).toFixed(2)} (versão ${versao})`,
      },
    }),
  ]);

  return { estado: estadoDocumento, aviso: resultado.simulado ? "Valores simulados com alíquotas nominais informadas pela empresa." : "" };
}
