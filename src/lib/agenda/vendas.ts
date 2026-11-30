// Rotinas da spec 05 (vendas), registradas em src/lib/agenda/index.ts.
// Só `import type` de ./index, para não criar ciclo na carga dos módulos.
import type { Rotina } from "./index";
import { today } from "@/lib/contabil/datas";
import { gerarRecorrentes } from "@/lib/servicos/vendas";
import { enviarLembretes } from "@/lib/servicos/cobranca";
import { importarRetornosDaPasta } from "@/lib/servicos/boletos";

/** Dia de hoje (meio-dia UTC) no fuso da empresa (Company.timezone, carregado por rodarVencidas), no instante da rodada. */
export const diaDaRodada = (agora: Date): Date => today(agora);

export const ROTINAS_VENDAS: Rotina[] = [
  {
    chave: "faturas:recorrentes",
    titulo: "Gerar faturas e contas recorrentes",
    async rodar(agora) {
      const r = await gerarRecorrentes(diaDaRodada(agora));
      if (r.erros.length) throw new Error(`${r.gerados} gerado(s); falhas: ${r.erros.join(" · ")}`);
      return `${r.gerados} documento(s) gerado(s).`;
    },
  },
  {
    chave: "faturas:lembretes",
    titulo: "Enviar lembretes de cobrança",
    async rodar(agora) {
      const r = await enviarLembretes(diaDaRodada(agora));
      if (r.falhas.length) throw new Error(`${r.enviados} lembrete(s) na caixa de saída; falhas: ${r.falhas.join(" · ")}`);
      return `${r.enviados} lembrete(s) na caixa de saída.`;
    },
  },
  // spec 13 [Z2]: retorno de cobrança deixado pelo banco na pasta COBRANCA_RETORNO_DIR
  {
    chave: "boletos:retorno",
    titulo: "Importar retornos de cobrança da pasta do banco",
    async rodar() {
      return importarRetornosDaPasta();
    },
  },
];
