// Agenda de rotinas automáticas. Cada rotina é idempotente (rodar duas vezes no mesmo dia não duplica);
// a trava em JobRun.lockedUntil impede que duas execuções da mesma rotina rodem ao mesmo tempo,
// mesmo em processos diferentes (servidor e `npm run agenda`).
// Quem roda: src/instrumentation.ts (a cada 15 min dentro do servidor) ou `npm run agenda` (cron).
import { prisma } from "@/lib/db";
import { carregarFuso } from "@/lib/fuso";
import { enviarPendentes } from "@/lib/email";
import { rotinasContabilidade } from "@/lib/servicos/rotinas-contabilidade";
import { ROTINAS_VENDAS } from "./vendas";
import { rotinaRelatoriosAgendados } from "@/lib/servicos/relatorios/agendados";
import { rotinaPedidosRedefinicao } from "@/lib/servicos/usuarios";
import { gerarBackup, rotacionar, ultimoBackup } from "@/lib/backup";
import { gerarPendentes, processarEventos, provedorAtivo } from "@/lib/cobranca-online/servico";
import { consultarPendentes, provedorNotaAtivo } from "@/lib/nota/servico";

export interface Rotina {
  chave: string;
  titulo: string;
  /** Faz o trabalho; o texto devolvido vira a última mensagem da rotina. `{ desligado: true }` grava status DESLIGADO. */
  rodar(agora: Date): Promise<string | void | { desligado: true; mensagem: string }>;
}

export interface ResultadoRotina {
  chave: string;
  titulo: string;
  status: "OK" | "ERRO" | "OCUPADA" | "DESLIGADO";
  mensagem: string;
}

/** Quanto tempo a trava dura. Se o processo cair no meio, a rotina volta a rodar depois disso. */
const TRAVA_MS = 10 * 60_000;

const registro = new Map<string, Rotina>();

/** Registra (ou troca) uma rotina. As specs seguintes registram as delas aqui. */
export function registrarRotina(r: Rotina) {
  registro.set(r.chave, r);
}

export function rotinas(): Rotina[] {
  return [...registro.values()];
}

registrarRotina({
  chave: "email:enviar",
  titulo: "Enviar e-mails da caixa de saída",
  async rodar() {
    const r = await enviarPendentes();
    if (r.desligado) return { desligado: true, mensagem: "Envio desligado: as mensagens ficam na caixa de saída." };
    return `${r.enviadas} enviada(s), ${r.falhas} com falha.`;
  },
});

// Spec 03: entregas de webhooks (import dinâmico: webhooks depende da auditoria, não da agenda).
registrarRotina({
  chave: "webhooks:enviar",
  titulo: "Enviar webhooks aos aplicativos conectados",
  async rodar(agora) {
    const r = await (await import("@/lib/webhooks")).enviarWebhooks(agora);
    return `${r.enviados} enviado(s), ${r.falhas} com falha.`;
  },
});
for (const r of rotinasContabilidade()) registrarRotina(r); // spec 08
registrarRotina(rotinaRelatoriosAgendados); // spec 11

// spec 05: faturas recorrentes e lembretes de cobrança
for (const r of ROTINAS_VENDAS) registrarRotina(r);

// spec seguranca-dados (dev-3): backup cifrado a cada 24 h, com rotação
registrarRotina({
  chave: "backup:diario",
  titulo: "Backup diário cifrado",
  async rodar() {
    const ultimo = await ultimoBackup();
    if (!ultimo || Date.now() - ultimo.getTime() > 24 * 3600_000) await gerarBackup();
    const apagados = await rotacionar();
    return apagados.length > 0 ? `Backup pronto; a rotação apagou ${apagados.length} arquivo(s).` : "Backup pronto.";
  },
});

// spec cobranca-asaas (dev-2): processar eventos do webhook e gerar cobranças pendentes
registrarRotina({
  chave: "cobranca:eventos",
  titulo: "Processar eventos de cobrança online",
  async rodar() {
    if (!(await provedorAtivo())) return { desligado: true, mensagem: "Cobrança online desligada." };
    const r = await processarEventos();
    return `${r.processados} processado(s), ${r.erros} erro(s).`;
  },
});

registrarRotina({
  chave: "cobranca:gerar",
  titulo: "Gerar cobranças online pendentes",
  async rodar() {
    if (!(await provedorAtivo())) return { desligado: true, mensagem: "Cobrança online desligada." };
    const r = await gerarPendentes();
    return `${r.geradas} gerada(s), ${r.erros} erro(s).`;
  },
});

// spec nfse-emissao (dev-2): consultar NFS-e em processamento
registrarRotina({
  chave: "nota:consultar",
  titulo: "Consultar NFS-e em processamento",
  async rodar() {
    if (!(await provedorNotaAtivo())) return { desligado: true, mensagem: "Emissão de NFS-e desligada." };
    const r = await consultarPendentes();
    return `${r.atualizadas} atualizada(s), ${r.erros} erro(s).`;
  },
});

/** Rotinas que, além da rodada de 15 min, rodam a cada minuto dentro do servidor (spec 14, F14). */
export const ROTINAS_DE_MINUTO: Rotina[] = [rotinaPedidosRedefinicao];
for (const r of ROTINAS_DE_MINUTO) registrarRotina(r);

/**
 * Pega a trava da rotina e devolve até quando ela vale; null se outra execução está com ela. Usa o
 * instante da gravação, não o início da rodada: depois de rotinas lentas, uma trava contada do início
 * já nasceria vencida e outro processo rodaria a mesma rotina junto.
 */
async function travar(chave: string, travaMs = TRAVA_MS): Promise<Date | null> {
  try {
    await prisma.jobRun.create({ data: { key: chave } });
  } catch {
    // já existe (ou outra execução acabou de criar): segue para a trava condicional
  }
  const agora = new Date();
  const ate = new Date(agora.getTime() + travaMs);
  const r = await prisma.jobRun.updateMany({
    where: { key: chave, OR: [{ lockedUntil: null }, { lockedUntil: { lt: agora } }] },
    data: { lockedUntil: ate },
  });
  return r.count === 1 ? ate : null;
}

/**
 * Renova a trava enquanto a rotina roda (a cada 1/3 da duração), para uma rotina longa não perder a
 * trava no meio. Só renova se a trava ainda é desta execução (mesmo lockedUntil). `parar` espera a
 * renovação em andamento e devolve o lockedUntil atual desta execução, para soltar só a trava dela.
 */
function manterTrava(chave: string, inicio: Date, travaMs: number): { parar: () => Promise<Date> } {
  let ate = inicio;
  let emAndamento: Promise<void> = Promise.resolve();
  const t = setInterval(() => {
    const novo = new Date(Date.now() + travaMs);
    emAndamento = prisma.jobRun
      .updateMany({ where: { key: chave, lockedUntil: ate }, data: { lockedUntil: novo } })
      .then((r) => {
        if (r.count === 1) ate = novo;
      })
      .catch((e) => console.error(`Agenda: não renovou a trava de ${chave}.`, e));
  }, Math.max(10, Math.floor(travaMs / 3)));
  t.unref?.();
  return {
    parar: async () => {
      clearInterval(t);
      await emAndamento;
      return ate;
    },
  };
}

export interface OpcoesRodada {
  /** Duração da trava (padrão 10 min); renovada enquanto a rotina roda. */
  travaMs?: number;
}

/** Roda as rotinas (todas as registradas, por padrão), uma de cada vez, gravando o resultado. */
export async function rodarVencidas(agora: Date = new Date(), lista: Rotina[] = rotinas(), opcoes: OpcoesRodada = {}): Promise<ResultadoRotina[]> {
  // F10: o `npm run agenda` não passa pela instrumentação do servidor; sem isto, today() das rotinas usaria o fuso padrão
  await carregarFuso();
  const out: ResultadoRotina[] = [];
  const travaMs = opcoes.travaMs ?? TRAVA_MS;
  for (const r of lista) {
    const ate = await travar(r.chave, travaMs);
    if (!ate) {
      out.push({ chave: r.chave, titulo: r.titulo, status: "OCUPADA", mensagem: "Já está rodando." });
      continue;
    }
    let status: "OK" | "ERRO" | "DESLIGADO" = "OK";
    let mensagem = "";
    let travaAtual = ate;
    const trava = manterTrava(r.chave, ate, travaMs);
    try {
      const resultado = await r.rodar(agora);
      if (resultado && typeof resultado === "object") {
        status = "DESLIGADO";
        mensagem = resultado.mensagem;
      } else {
        mensagem = resultado || "Concluída.";
      }
    } catch (e) {
      status = "ERRO";
      mensagem = e instanceof Error ? e.message : String(e);
    } finally {
      travaAtual = await trava.parar();
    }
    // Solta a trava só se ela ainda é desta execução; se outra a pegou (trava vencida), só grava o resultado.
    const resultado = { lastRunAt: agora, lastStatus: status, lastMessage: mensagem };
    const soltou = await prisma.jobRun.updateMany({ where: { key: r.chave, lockedUntil: travaAtual }, data: { ...resultado, lockedUntil: null } });
    if (soltou.count !== 1) await prisma.jobRun.update({ where: { key: r.chave }, data: resultado });
    out.push({ chave: r.chave, titulo: r.titulo, status, mensagem });
  }
  return out;
}

/** Tique do agendador que não começa enquanto o anterior ainda roda. */
export function semSobreposicao<T>(fn: () => Promise<T>): () => Promise<T | undefined> {
  let rodando = false;
  return async () => {
    if (rodando) return undefined;
    rodando = true;
    try {
      return await fn();
    } finally {
      rodando = false;
    }
  };
}

const INTERVALO_MS = 15 * 60_000;
const MINUTO_MS = 60_000;
const PRIMEIRA_MS = 30_000;

/** Liga o agendador dentro do servidor: uma rodada 30 s depois de subir e outra a cada 15 min; as rotinas de minuto, a cada minuto. */
export function iniciarAgenda() {
  const g = globalThis as unknown as { __agendaPrumo?: boolean };
  if (g.__agendaPrumo) return;
  g.__agendaPrumo = true;
  // Um tique só começa quando o anterior terminou; entre processos, a trava do banco cuida.
  const rodada = semSobreposicao(() =>
    rodarVencidas().catch((e) => {
      console.error("Agenda: falha ao rodar as rotinas.", e);
    }),
  );
  setTimeout(rodada, PRIMEIRA_MS).unref?.();
  setInterval(rodada, INTERVALO_MS).unref?.();
  const deMinuto = semSobreposicao(() =>
    rodarVencidas(new Date(), ROTINAS_DE_MINUTO).catch((e) => {
      console.error("Agenda: falha ao rodar as rotinas de minuto.", e);
    }),
  );
  setInterval(deMinuto, MINUTO_MS).unref?.();
}
