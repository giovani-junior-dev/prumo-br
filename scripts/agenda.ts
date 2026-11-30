/* Roda as rotinas automáticas uma vez e sai. Uso: npm run agenda   (todas)
 *                                                 npm run agenda -- usuarios:redefinicoes   (só as chaves dadas)
 * Para o Agendador de Tarefas do Windows ou cron, quando o servidor roda com AGENDA_DESLIGADA=1.
 * Código de saída 1 se alguma rotina terminou com erro ou se houve erro não tratado (logado com a
 * pilha); um erro solto de rede (socket que caiu) não derruba as rotinas que faltam.
 */
import { escolherRotinas, executarAgenda } from "../src/lib/agenda/cli";

void executarAgenda(escolherRotinas(process.argv.slice(2)));
