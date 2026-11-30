// Apoio dos testes que chamam a página (server component) e olham a árvore de elementos que ela
// devolve, sem renderizar: componentes, chaves e props que a página passa para o cliente.
import { isValidElement, type ReactElement } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Elemento = ReactElement<any>;

/** Todos os elementos da árvore (filhos e props que são elementos) que passam no filtro. */
export function elementos(raiz: unknown, filtro: (e: Elemento) => boolean = () => true): Elemento[] {
  const achados: Elemento[] = [];
  const visitar = (no: unknown) => {
    if (Array.isArray(no)) return no.forEach(visitar);
    if (!isValidElement(no)) return;
    const e = no as Elemento;
    if (filtro(e)) achados.push(e);
    for (const v of Object.values(e.props ?? {})) visitar(v);
  };
  visitar(raiz);
  return achados;
}

/** Elementos de um componente (pela função) na árvore. */
export const doTipo = (raiz: unknown, tipo: unknown) => elementos(raiz, (e) => e.type === tipo);

/** Texto puro da árvore (strings e números), para achar rótulos de botões. */
export function textoDe(no: unknown): string {
  if (typeof no === "string" || typeof no === "number") return String(no);
  if (Array.isArray(no)) return no.map(textoDe).join("");
  if (isValidElement(no)) return textoDe((no as Elemento).props?.children);
  return "";
}

/** Quantas vezes o texto aparece nos dados que a página manda ao cliente (props, listas e objetos). */
export function ocorrencias(raiz: unknown, valor: string): number {
  const vistos = new Set<unknown>();
  const contar = (no: unknown): number => {
    if (no === valor) return 1;
    if (!no || typeof no !== "object" || vistos.has(no)) return 0;
    vistos.add(no);
    if (Array.isArray(no)) return no.reduce((t: number, x) => t + contar(x), 0);
    if (isValidElement(no)) return contar((no as Elemento).props);
    return Object.values(no).reduce((t: number, x) => t + contar(x), 0);
  };
  return contar(raiz);
}
