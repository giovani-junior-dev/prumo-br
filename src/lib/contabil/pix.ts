// Pix estático (BR Code) [V28, S16]: payload EMV do Banco Central, sem banco nem rede.
// Campos: 00 formato, 26 conta (GUI br.gov.bcb.pix + chave), 52 MCC, 53 moeda (986), 54 valor,
// 58 país, 59 nome, 60 cidade, 62 dados adicionais (05 txid) e 63 CRC16-CCITT.

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF), em 4 dígitos hexadecimais maiúsculos. */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(texto)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, "0")}${valor}`;

/** Sem acento e só caracteres que os aplicativos de banco aceitam no nome e na cidade. */
export function textoPix(s: string, max: number): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 .\-/&]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** txid do Pix: só letras e números, até 25. O número da fatura FAT-0001 vira FAT0001. */
export function txidPix(numero: string): string {
  return numero.replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
}

export interface DadosPix {
  chave: string;
  nome: string;
  cidade: string;
  /** Centavos; sem valor (ou zero), o pagador digita o valor. */
  valor?: number | null;
  txid?: string;
}

/** Payload "Pix copia e cola" (o mesmo texto vira o QR Code). */
export function brCode(p: DadosPix): string {
  const conta = campo("00", "br.gov.bcb.pix") + campo("01", p.chave.trim());
  const valor = p.valor && p.valor > 0 ? campo("54", (p.valor / 100).toFixed(2)) : "";
  const corpo =
    campo("00", "01") +
    campo("26", conta) +
    campo("52", "0000") +
    campo("53", "986") +
    valor +
    campo("58", "BR") +
    campo("59", textoPix(p.nome, 25)) +
    campo("60", textoPix(p.cidade, 15)) +
    campo("62", campo("05", p.txid ? txidPix(p.txid) : "***")) +
    "6304";
  return corpo + crc16(corpo);
}
