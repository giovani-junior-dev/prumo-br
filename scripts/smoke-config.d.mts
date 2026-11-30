export function configSmoke(env: Record<string, string | undefined>): { porta: number; base: string; usarServidorExterno: boolean };
export function configEstresse(
  env: Record<string, string | undefined>,
  nucleos: number,
): { repeticoes: number; carga: number; papeis: string[] } | null;
export function configNavegacao(env: Record<string, string | undefined>): { repeticoes: number; espera: number; papeis: string[] } | null;

export type CasoNavegacao = {
  nome: string;
  de: string;
  clicar: string;
  preencher?: { seletor: string; valor: string }[];
  para?: string;
  paraPrefixo?: string;
  titulo: string;
};
export function prepararCasoNavegacao(caso: CasoNavegacao, sufixo: string): CasoNavegacao & { preencher: { seletor: string; valor: string }[] };
export function telaTrocou(caso: CasoNavegacao, atual: { pathname: string; titulo: string | null }): boolean;
export const SEM_LOGIN: "SEM_LOGIN";
export function rotasDoPapel<T extends { semLogin?: boolean; papeis?: string[] }>(lista: T[], papel: string): T[];
export function conferirArquivo(rota: { rota: string; arquivo?: string }, resposta: { status: number; tipo: string | null; inicio: string }): string[];
