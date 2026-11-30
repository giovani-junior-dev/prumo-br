export type StatusExterno = "PENDENTE" | "VENCIDA" | "RECEBIDA" | "ESTORNADA" | "CANCELADA";
export interface CobrancaExterna {
  externoId: string;
  status: StatusExterno;
  valor: number;
  referencia: string;
  invoiceUrl: string;
}
export interface DadosPagamento {
  pixPayload: string;
  pixImagem: string;
  linhaDigitavel: string;
  invoiceUrl: string;
}
export type TipoEvento = "RECEBIDA" | "VENCIDA" | "ESTORNADA" | "CANCELADA" | "OUTRO";
export interface EventoLido {
  eventoId: string;
  tipo: TipoEvento;
  tipoOriginal: string;
  externoId: string;
  referencia: string;
  valor: number;
  valorLiquido: number;
  pagoEm: Date | null;
}
export class ErroProvedor extends Error {
  constructor(
    m: string,
    public temporaria: boolean,
    public status?: number,
  ) {
    super(m);
  }
}
export class TempoEsgotado extends ErroProvedor {}
export interface ProvedorCobranca {
  testar(): Promise<{ ok: true; conta: string } | { ok: false; erro: string }>;
  buscarOuCriarCliente(c: {
    nome: string;
    documento: string;
    email: string;
    referencia: string;
  }): Promise<string>;
  criarCobranca(i: {
    clienteId: string;
    valor: number;
    vencimento: Date;
    descricao: string;
    referencia: string;
  }): Promise<CobrancaExterna>;
  buscarPorReferencia(referencia: string): Promise<CobrancaExterna[]>;
  dadosDePagamento(externoId: string): Promise<DadosPagamento>;
  cancelar(externoId: string): Promise<void>;
  estornar(externoId: string): Promise<void>;
  lerEvento(corpo: unknown): EventoLido | null;
}
