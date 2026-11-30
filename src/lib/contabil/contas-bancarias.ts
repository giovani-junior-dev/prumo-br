// Código contábil das contas bancárias (spec 13, Z8). Função pura.
//
// As nove primeiras ficam em 1.1.01 a 1.1.09, como sempre. Da décima em diante, um nível abaixo da
// última: 1.1.09.01 a 1.1.09.99, depois 1.1.09.99.01 e assim por diante. Cada nível tem dois dígitos,
// então a ordem por código (do banco e dos relatórios) é a ordem de criação, e todos os bancos ficam
// entre 1.1.01 e 1.1.10 (clientes a receber). Nunca se esgota e não muda o código de conta existente.

const DO_GRUPO = /^1\.1\.0[1-9](\.\d{2})*$/;

/** Código seguinte ao último banco: soma 1 no último nível; no fim do nível, abre outro abaixo. */
function seguinte(codigo: string): string {
  const partes = codigo.split(".");
  const ultimo = Number(partes[partes.length - 1]);
  const limite = partes.length === 3 ? 9 : 99;
  if (ultimo < limite) return [...partes.slice(0, -1), String(ultimo + 1).padStart(2, "0")].join(".");
  return `${codigo}.01`;
}

/** Código da próxima conta bancária, a partir de todos os códigos do plano de contas. */
export function proximoCodigoBancario(codigos: string[]): string {
  const existentes = new Set(codigos);
  const ultimo = codigos.filter((c) => DO_GRUPO.test(c)).sort().at(-1);
  let codigo = ultimo ? seguinte(ultimo) : "1.1.01";
  while (existentes.has(codigo)) codigo = seguinte(codigo);
  return codigo;
}
