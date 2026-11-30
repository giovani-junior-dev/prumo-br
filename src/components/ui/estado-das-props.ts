"use client";
import { useState, type Dispatch, type SetStateAction } from "react";

/**
 * Estado local criado a partir das props, recriado quando a `assinatura` dos dados muda.
 * No Next 16 o componente cliente segue montado quando a página revalida ou só os searchParams
 * mudam: `useState(() => props)` sozinho ficaria com o valor velho. Ajuste durante o render
 * (padrão do React para "estado que depende de prop"), sem remontar: a mensagem do formulário fica.
 */
export function useEstadoDasProps<T>(assinatura: string, criar: () => T): [T, Dispatch<SetStateAction<T>>] {
  const [base, setBase] = useState(assinatura);
  const [valor, setValor] = useState(criar);
  if (base !== assinatura) {
    setBase(assinatura);
    setValor(criar());
  }
  return [valor, setValor];
}
