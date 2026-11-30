// Regras puras de projetos: status, faturamento, horas e lucratividade. Valores em centavos.
import { formatBRL, roundCents } from "./dinheiro";
import { caber, LIMITES } from "@/lib/limites";

export const PROJECT_STATUS = ["DRAFT", "IN_PROGRESS", "CLOSED"] as const;
export type ProjectStatus = (typeof PROJECT_STATUS)[number];

/** Caminho do projeto: rascunho → em andamento → encerrado, e de volta um passo por vez. */
const STATUS_FLOW: Record<ProjectStatus, ProjectStatus[]> = {
  DRAFT: ["IN_PROGRESS"],
  IN_PROGRESS: ["CLOSED", "DRAFT"],
  CLOSED: ["IN_PROGRESS"],
};

export function podeMudarStatus(de: string, para: string): boolean {
  return (STATUS_FLOW[de as ProjectStatus] ?? []).includes(para as ProjectStatus);
}

// ---------- Faturamento ----------

export const CHARGE_TYPES = ["HOURLY", "FIXED", "NON_BILLABLE"] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];
export const CHARGE_LABEL: Record<ChargeType, string> = { HOURLY: "Por hora", FIXED: "Valor fechado", NON_BILLABLE: "Não faturável" };
export const BILLING_MODES = ["HOURLY", "FIXED"] as const;
export const BILLING_LABEL: Record<(typeof BILLING_MODES)[number], string> = { HOURLY: "Por hora (tarefas e despesas)", FIXED: "Valor fechado" };

export interface ApontamentoFat {
  id: string;
  date: Date;
  minutes: number;
  description: string;
  userName: string;
  invoiced: boolean;
}
export interface TarefaFat {
  id: string;
  name: string;
  rate: number;
  chargeType: string;
  fixedAmount: number;
  billed: boolean;
  entries: ApontamentoFat[];
}
/** Despesa a repassar ao cliente. Genérica: despesa de funcionário hoje, linha de conta a pagar na spec 07. */
export interface DespesaFat {
  id: string;
  date: Date;
  payee: string;
  description: string;
  amount: number;
}
export interface ProjetoFat {
  name: string;
  /** Preço fechado do contrato (0 = projeto por hora). */
  fixedPrice: number;
  /** Quanto do preço fechado já está em faturas não anuladas. */
  fixedBilled: number;
  tasks: TarefaFat[];
  /** Despesas faturáveis ainda não cobradas. */
  despesas: DespesaFat[];
}

export type ModoHoras = "TAREFA" | "DETALHADO" | "AGRUPADO" | "NENHUM";
export type ModoDespesas = "SEPARADAS" | "AGRUPADAS" | "NENHUMA";
export interface EscolhaFatura {
  horas: ModoHoras;
  /** Tarefas que entram; ausente = todas. */
  tarefas?: string[];
  /** Só apontamentos até esta data. */
  ate?: Date;
  despesas: ModoDespesas;
  /** Despesas que entram; ausente = todas. */
  despesasIds?: string[];
  /** Parcela do preço fechado: percentual (ex.: 30) ou valor em centavos. */
  fixo?: { tipo: "PERCENTUAL" | "VALOR"; valor: number };
}
export interface LinhaFatura {
  tipo: "HORAS" | "TAREFA_FIXA" | "DESPESA" | "VALOR_FECHADO";
  description: string;
  quantity: number;
  unitPrice: number;
  /** Spec 07 e 13 [Z10]: ids das despesas de origem (`DespesaFat.id`): uma na linha separada, todas na agrupada. */
  origens?: string[];
}
export interface FaturaMontada {
  linhas: LinhaFatura[];
  /** O que a fatura cobra e deve ser marcado como faturado. */
  apontamentos: string[];
  tarefas: string[];
  despesas: string[];
  valorFechado: number;
  total: number;
  /** G2: observação da fatura (rateio de centavos entre as linhas de horas); vazia quando não há. */
  observacao?: string;
}

/** G2: observação fixa quando o rateio mudou o centavo de alguma linha de horas. */
export const OBS_CENTAVOS_REPARTIDOS = "Centavos de arredondamento distribuídos entre as linhas de horas.";

const FIM_DA_LINHA_DE_HORAS = /\((\d+)h(\d{2}) × R\$\s?([\d.]+,\d{2})\/h\)$/;

/** I1: a linha de horas que o rateio mudou (1 × valor, "(0h20 × R$ 150,00/h)" no fim) cobra exatamente 1 centavo a mais ou a menos que minutos × taxa / 60. */
function centavoDoRateio(linhas: { description: string; quantity: number; unitPrice: number }[]): boolean {
  return linhas.some((l) => {
    const m = FIM_DA_LINHA_DE_HORAS.exec(l.description);
    if (!m || l.quantity !== 1) return false;
    const taxa = Number(m[3].replace(/\./g, "").replace(",", ""));
    return Math.abs(l.unitPrice - valorDasHoras(Number(m[1]) * 60 + Number(m[2]), taxa)) === 1;
  });
}

/**
 * H3 e I1: observação do rateio de um documento, lida das linhas dele (não é gravada). Só em fatura (INVOICE) de
 * projeto e só quando alguma linha de horas difere 1 centavo de minutos × taxa / 60; texto livre noutro documento ou
 * preço mudado à mão não mostram nada. Se a linha for editada e o centavo sair, a observação some sozinha.
 */
export function observacaoDoRateio(doc: { type: string; projectId: string | null; lines: { description: string; quantity: number; unitPrice: number }[] }): string {
  return doc.type === "INVOICE" && doc.projectId && centavoDoRateio(doc.lines) ? OBS_CENTAVOS_REPARTIDOS : "";
}

/** 2h30 */
export function horasMinutos(minutes: number): string {
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}

/** R12: minutos × taxa por hora / 60, arredondado uma vez. */
export const valorDasHoras = (minutes: number, rate: number) => Math.round((minutes * rate) / 60);

/**
 * G3: valor de cada apontamento de um projeto pelo rateio do projeto ("a fatura manda"), na ordem de data (empate:
 * id). A fatura reparte só entre os apontamentos que ela cobra: quando leva parte deles, um apontamento pode diferir
 * 1 centavo deste valor.
 */
export function valoresDosApontamentos(apontamentos: { id: string; date: Date; minutes: number; rate: number }[]): Map<string, number> {
  const ordem = [...apontamentos].sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id));
  const valores = valoresDasHoras(ordem);
  return new Map(ordem.map((a, k) => [a.id, valores[k]]));
}

/**
 * R12, G2 e H3: linha de horas num formato só, 1 × o valor, com a duração e a taxa no fim da descrição
 * ("(0h20 × R$ 150,00/h)"): horas × taxa nem sempre fecha em centavos (0,33 h × R$ 150,00 daria R$ 49,50) e o rateio
 * pode mudar um centavo. O fim fixo deixa `observacaoDoRateio` ler a linha de volta.
 */
const linhaDeHoras = (description: string, minutes: number, rate: number, valor: number): LinhaFatura => {
  const fim = ` (${horasMinutos(minutes)} × ${formatBRL(rate)}/h)`;
  // spec 14 (G1): o texto do apontamento cabe no limite da linha sem cortar o fim que observacaoDoRateio lê
  return { tipo: "HORAS", description: `${caber(description, LIMITES.descricao - fim.length)}${fim}`, quantity: 1, unitPrice: valor };
};

/**
 * F7: reparte round(Σ minutos × taxa / 60) entre as linhas, como o `converter` do câmbio: cada linha leva a parte
 * inteira da dela e os centavos que sobram vão para os maiores restos (empate: a primeira). Assim o total é o mesmo
 * nos modos por tarefa, detalhado e agrupado, e nos relatórios e telas que listam horas.
 */
export function valoresDasHoras(itens: { minutes: number; rate: number }[]): number[] {
  const minutosVezesTaxa = itens.map((h) => h.minutes * h.rate);
  const partes = minutosVezesTaxa.map((x) => Math.floor(x / 60));
  let sobra = Math.round(minutosVezesTaxa.reduce((a, b) => a + b, 0) / 60) - partes.reduce((a, b) => a + b, 0);
  const ordem = minutosVezesTaxa.map((x, i) => ({ i, resto: x % 60 })).sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of ordem) {
    if (sobra-- <= 0) break;
    partes[i]++;
  }
  return partes;
}
const dataBR = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;

/** Apontamentos por hora ainda não faturados, até a data (se houver). */
function abertos(t: TarefaFat, ate?: Date) {
  return t.entries.filter((e) => !e.invoiced && (!ate || e.date.getTime() <= ate.getTime()));
}

/** Monta as linhas da fatura do projeto conforme a escolha do assistente. Não grava nada. */
export function montarFatura(p: ProjetoFat, escolha: EscolhaFatura): FaturaMontada {
  const linhas: LinhaFatura[] = [];
  const apontamentos: string[] = [];
  const tarefas: string[] = [];
  const escolhidas = p.tasks.filter((t) => t.chargeType !== "NON_BILLABLE" && (!escolha.tarefas || escolha.tarefas.includes(t.id)));

  if (escolha.horas !== "NENHUM") {
    let minutosAgrupados = 0;
    let valorAgrupado = 0;
    // R12: minutos × taxa de todas as tarefas, dividido por 60 e arredondado só no fim
    let minutosVezesTaxa = 0;
    // F7: linhas de horas (por tarefa ou por apontamento), valoradas depois de todas juntas
    const porHora: { i: number; minutes: number; rate: number }[] = [];
    const linhaPorHora = (description: string, minutes: number, rate: number) => {
      porHora.push({ i: linhas.length, minutes, rate });
      linhas.push({ tipo: "HORAS", description, quantity: 0, unitPrice: 0 });
    };
    for (const t of escolhidas) {
      if (t.chargeType === "FIXED") {
        if (t.billed || t.fixedAmount <= 0) continue;
        tarefas.push(t.id);
        if (escolha.horas === "AGRUPADO") valorAgrupado += t.fixedAmount;
        else linhas.push({ tipo: "TAREFA_FIXA", description: `${t.name} (valor fechado)`, quantity: 1, unitPrice: t.fixedAmount });
        continue;
      }
      const entries = abertos(t, escolha.ate);
      if (!entries.length) continue;
      apontamentos.push(...entries.map((e) => e.id));
      const minutes = entries.reduce((a, e) => a + e.minutes, 0);
      if (escolha.horas === "AGRUPADO") {
        minutosAgrupados += minutes;
        minutosVezesTaxa += minutes * t.rate;
      } else if (escolha.horas === "TAREFA") {
        linhaPorHora(t.name, minutes, t.rate);
      } else {
        for (const e of [...entries].sort((a, b) => a.date.getTime() - b.date.getTime())) {
          const desc = `${t.name} — ${dataBR(e.date)} — ${e.userName}${e.description ? `: ${e.description}` : ""}`;
          linhaPorHora(desc, e.minutes, t.rate);
        }
      }
    }
    const valores = valoresDasHoras(porHora);
    porHora.forEach((h, k) => (linhas[h.i] = linhaDeHoras(linhas[h.i].description, h.minutes, h.rate, valores[k])));
    valorAgrupado += Math.round(minutosVezesTaxa / 60);
    if (escolha.horas === "AGRUPADO" && valorAgrupado > 0) {
      linhas.push({ tipo: "HORAS", description: `Serviços — ${p.name} (${horasMinutos(minutosAgrupados)})`, quantity: 1, unitPrice: valorAgrupado });
    }
  }

  let valorFechado = 0;
  if (escolha.fixo) {
    const falta = p.fixedPrice - p.fixedBilled;
    const { tipo, valor } = escolha.fixo;
    valorFechado = tipo === "PERCENTUAL" ? Math.round((p.fixedPrice * valor) / 100) : Math.round(valor);
    if (valorFechado <= 0) throw new Error("Informe o percentual ou o valor da parcela do valor fechado.");
    if (valorFechado > falta) throw new Error(`A parcela passa do que falta faturar do valor fechado (R$ ${(falta / 100).toFixed(2).replace(".", ",")}).`);
    const description = tipo === "PERCENTUAL" ? `${p.name} — ${String(valor).replace(".", ",")}% do valor fechado` : `${p.name} — parcela do valor fechado`;
    linhas.unshift({ tipo: "VALOR_FECHADO", description, quantity: 1, unitPrice: valorFechado });
  }

  const despesas = escolha.despesas === "NENHUMA" ? [] : p.despesas.filter((d) => !escolha.despesasIds || escolha.despesasIds.includes(d.id));
  if (escolha.despesas === "SEPARADAS") {
    for (const d of despesas) linhas.push({ tipo: "DESPESA", description: `Despesa: ${d.payee}${d.description ? ` — ${d.description}` : ""}`, quantity: 1, unitPrice: d.amount, origens: [d.id] });
  } else if (escolha.despesas === "AGRUPADAS" && despesas.length) {
    linhas.push({ tipo: "DESPESA", description: `Despesas do projeto (${despesas.length})`, quantity: 1, unitPrice: despesas.reduce((a, d) => a + d.amount, 0), origens: despesas.map((d) => d.id) });
  }

  if (!linhas.length) throw new Error("Não há horas, despesas ou valor fechado a faturar com essa escolha.");
  // mesmo arredondamento do documento (grossLineAmount), para o total bater com a fatura gravada
  const total = linhas.reduce((a, l) => a + roundCents(l.quantity * l.unitPrice), 0);
  return { linhas, apontamentos, tarefas, despesas: despesas.map((d) => d.id), valorFechado, total, observacao: centavoDoRateio(linhas) ? OBS_CENTAVOS_REPARTIDOS : "" };
}

/** Quanto do projeto ainda pode ser faturado: horas por hora, tarefas fechadas, despesas e o resto do valor fechado. */
export function aFaturar(p: ProjetoFat): number {
  const fixas = p.tasks.reduce((a, t) => a + (t.chargeType === "FIXED" && !t.billed ? t.fixedAmount : 0), 0);
  // G3: as horas em aberto do projeto, arredondadas uma vez, como a fatura cobraria
  const minutosVezesTaxa = p.tasks.reduce((a, t) => a + (t.chargeType === "HOURLY" ? abertos(t).reduce((m, e) => m + e.minutes, 0) * t.rate : 0), 0);
  const despesas = p.despesas.reduce((a, d) => a + d.amount, 0);
  return fixas + Math.round(minutosVezesTaxa / 60) + despesas + Math.max(0, p.fixedPrice - p.fixedBilled);
}

// ---------- Horas ----------

export const PASSOS_CRONOMETRO = [1, 6, 15] as const;

/** Minutos que o cronômetro grava: tempo decorrido arredondado para cima no passo (mínimo de um passo). */
export function minutosCronometro(inicio: Date, fim: Date, passo: number): number {
  const p = (PASSOS_CRONOMETRO as readonly number[]).includes(passo) ? passo : 1;
  const decorridos = Math.max(0, fim.getTime() - inicio.getTime()) / 60_000;
  return Math.max(p, Math.ceil(decorridos / p) * p);
}

/** Duração digitada: "1:30", "1,5", "2" (horas) ou "45m". Vazio = 0; inválido = null. */
export function parseHoras(texto: string): number | null {
  const t = texto.trim();
  if (!t) return 0;
  let m = /^(\d+):(\d{1,2})$/.exec(t);
  if (m) return Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
  m = /^(\d+)m$/.exec(t);
  if (m) return Number(m[1]);
  if (/^\d+([.,]\d+)?$/.test(t)) return Math.round(Number(t.replace(",", ".")) * 60);
  return null;
}

/** 1:30 — zero vira vazio para a célula da planilha. */
export function formatHM(minutes: number): string {
  if (!minutes) return "";
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Os 7 dias (segunda a domingo, meio-dia UTC) da semana da data. */
export function diasDaSemana(d: Date): Date[] {
  const meioDia = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12));
  const segunda = meioDia.getTime() - ((meioDia.getUTCDay() + 6) % 7) * 86_400_000;
  return Array.from({ length: 7 }, (_, i) => new Date(segunda + i * 86_400_000));
}

export type PlanoCelula =
  | { op: "nada" }
  | { op: "criar"; minutes: number }
  | { op: "alterar"; id: string; minutes: number }
  | { op: "apagar"; ids: string[] }
  | { op: "substituir"; ids: string[]; minutes: number }
  | { op: "bloqueada" };

/** O que salvar a célula (tarefa × dia) faz com os apontamentos que ela já tem. Faturado não muda. */
export function planejarCelula(existentes: { id: string; minutes: number; invoiced: boolean }[], novo: number): PlanoCelula {
  const atual = existentes.reduce((a, e) => a + e.minutes, 0);
  if (novo === atual) return { op: "nada" };
  if (existentes.some((e) => e.invoiced)) return { op: "bloqueada" };
  if (!existentes.length) return { op: "criar", minutes: novo };
  const ids = existentes.map((e) => e.id);
  if (novo === 0) return { op: "apagar", ids };
  if (existentes.length === 1) return { op: "alterar", id: ids[0], minutes: novo };
  return { op: "substituir", ids, minutes: novo };
}

// ---------- Custo e lucratividade ----------

const pct2 = (parte: number, todo: number) => Math.round((parte / todo) * 10_000) / 100;

/** Custo das horas: minutos × custo/hora de quem lançou (sem custo cadastrado = 0) / 60, arredondado uma vez (F9). */
export function custoDasHoras(apontamentos: { minutes: number; costRate: number | null }[]): number {
  return Math.round(apontamentos.reduce((a, e) => a + e.minutes * (e.costRate ?? 0), 0) / 60);
}

export interface ApontamentoPessoa {
  userId: string;
  userName: string;
  minutes: number;
  faturavel: boolean;
  costRate: number | null;
}
export interface LinhaPessoa {
  userId: string;
  userName: string;
  faturaveis: number;
  naoFaturaveis: number;
  total: number;
  /** % das horas que são faturáveis, com 2 casas. */
  pctFaturavel: number;
  custo: number;
  costRate: number | null;
}

/** Pessoa × horas faturáveis, não faturáveis, total, % faturável e custo. Ordenado por nome. */
export function resumoPorPessoa(apontamentos: ApontamentoPessoa[]): LinhaPessoa[] {
  const porPessoa = new Map<string, LinhaPessoa>();
  for (const e of apontamentos) {
    const l = porPessoa.get(e.userId) ?? { userId: e.userId, userName: e.userName, faturaveis: 0, naoFaturaveis: 0, total: 0, pctFaturavel: 0, custo: 0, costRate: e.costRate };
    if (e.faturavel) l.faturaveis += e.minutes;
    else l.naoFaturaveis += e.minutes;
    l.total += e.minutes;
    porPessoa.set(e.userId, l);
  }
  return [...porPessoa.values()]
    .map((l) => ({ ...l, pctFaturavel: l.total ? pct2(l.faturaveis, l.total) : 0, custo: custoDasHoras([{ minutes: l.total, costRate: l.costRate }]) }))
    .sort((a, b) => a.userName.localeCompare(b.userName, "pt-BR"));
}

/** Lucro = faturado − despesas − custo das horas. Margem em % do faturado (nula sem faturamento). */
export function lucratividade(v: { faturado: number; despesas: number; custoHoras: number }): { lucro: number; margem: number | null } {
  const lucro = v.faturado - v.despesas - v.custoHoras;
  return { lucro, margem: v.faturado ? pct2(lucro, v.faturado) : null };
}

// ---------- Agregados dos relatórios ----------

export interface MovimentoProjeto {
  projectId: string;
  name: string;
  receita: number;
  despesas: number;
  custoHoras: number;
}

const lucroDe = (m: { receita: number; despesas: number; custoHoras: number }) => lucratividade({ faturado: m.receita, despesas: m.despesas, custoHoras: m.custoHoras });

/** Financeiro por projeto: lucro e margem de cada um e do total. Projeto sem movimento sai. Ordenado por nome. */
export function financeiroProjetos(movimentos: MovimentoProjeto[]) {
  const linhas = movimentos
    .filter((m) => m.receita || m.despesas || m.custoHoras)
    .map((m) => ({ ...m, ...lucroDe(m) }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const soma = linhas.reduce((a, l) => ({ receita: a.receita + l.receita, despesas: a.despesas + l.despesas, custoHoras: a.custoHoras + l.custoHoras }), { receita: 0, despesas: 0, custoHoras: 0 });
  return { linhas, total: { ...soma, ...lucroDe(soma) } };
}

/** Resumo do projeto: realizado (horas e despesas) em % do estimado; sem estimativa, nulo. */
export function resumoProjeto(v: { estimado: number; realizado: number }) {
  return { pctEstimado: v.estimado ? pct2(v.realizado, v.estimado) : null };
}
