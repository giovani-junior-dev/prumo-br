// Retorno CNAB 240 de pagamentos montado a partir da remessa, como o banco devolve: código 2 no
// header de arquivo, NSA do banco e, em cada segmento A, nosso número, data e valor reais e as
// ocorrências (G059). Só para testes; nenhum dado real.

export interface OcorrenciaDoPagamento {
  /** até 5 códigos de 2 caracteres, ex.: "00", "AN", "AMAN" */
  ocorrencias: string;
  nossoNumero?: string;
  /** dd/mm/aaaa da efetivação (padrão: a data do pagamento) */
  dataReal?: string;
  /** centavos; padrão: o valor da remessa */
  valor?: number;
}

export interface OpcoesRetorno {
  nsa?: number;
  /** ocorrências do header de lote, pelo número do lote (ex.: { 1: "HA" }) */
  lotes?: Record<number, string>;
  /** fim de linha (padrão CRLF) */
  fim?: string;
}

const troca = (l: string, de: number, ate: number, v: string) => l.slice(0, de - 1) + v.padEnd(ate - de + 1, " ").slice(0, ate - de + 1) + l.slice(ate);

export function retornoDaRemessa(remessa: string, porSeuNumero: Record<string, OcorrenciaDoPagamento>, opts: OpcoesRetorno = {}): string {
  const linhas = remessa.split(/\r?\n/).filter(Boolean);
  const saida = linhas.map((l) => {
    const tipo = l[7];
    if (tipo === "0") return troca(troca(l, 143, 143, "2"), 158, 163, String(opts.nsa ?? 321).padStart(6, "0"));
    if (tipo === "1") return troca(l, 231, 240, opts.lotes?.[Number(l.slice(3, 7))] ?? "");
    if (tipo === "3" && l[13] === "A") {
      const seu = l.slice(73, 93).trim();
      const o = porSeuNumero[seu];
      if (!o) return l;
      const dataReal = (o.dataReal ?? `${l.slice(93, 95)}/${l.slice(95, 97)}/${l.slice(97, 101)}`).replace(/\//g, "");
      let r = troca(l, 135, 154, o.nossoNumero ?? `BCO${seu}`);
      r = troca(r, 155, 162, dataReal);
      r = troca(r, 163, 177, o.valor === undefined ? l.slice(119, 134) : String(o.valor).padStart(15, "0"));
      if (o.valor !== undefined) r = troca(r, 120, 134, String(o.valor).padStart(15, "0"));
      return troca(r, 231, 240, o.ocorrencias);
    }
    return l;
  });
  const fim = opts.fim ?? "\r\n";
  return saida.join(fim) + fim;
}
