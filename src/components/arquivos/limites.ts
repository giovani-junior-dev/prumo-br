// Limite de cada envio de arquivo por server action, usado pela tela (antes de enviar) e pela action.
// O corpo da action aceita 6 MB (next.config.ts): acima disso o Next recusa com erro genérico, por isso
// a tela confere antes (spec 14, revisão F4). Vale para a soma dos arquivos de um envio.
const MB = 1024 * 1024;

export interface LimiteArquivo {
  bytes: number;
  mensagem: string;
}

export const LIMITES_ARQUIVO = {
  csv: { bytes: 5 * MB, mensagem: "Arquivo maior que 5 MB." },
  extrato: { bytes: 4_000_000, mensagem: "Arquivo muito grande (máx. 4 MB)." },
  retornoCobranca: { bytes: 5 * MB, mensagem: "O arquivo passa de 5 MB: não parece um retorno de cobrança." },
  retornoLote: { bytes: 5 * MB, mensagem: "O arquivo de retorno passa de 5 MB." },
  envioCaixa: { bytes: 5 * MB, mensagem: "Arquivos somam mais de 5 MB." },
} satisfies Record<string, LimiteArquivo>;

export const passaDoLimiteArquivo = (arquivos: Iterable<{ size: number }>, limite: LimiteArquivo) => [...arquivos].reduce((t, f) => t + f.size, 0) > limite.bytes;
