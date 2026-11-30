"use client";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { passaDoLimiteArquivo, type LimiteArquivo } from "./limites";

/**
 * Campo de arquivo que confere o limite da action antes de enviar: acima dele o navegador barra o envio
 * (setCustomValidity) e a tela mostra a mensagem da própria action.
 */
export function ArquivoComLimite({ limite, ...props }: { limite: LimiteArquivo } & Omit<React.ComponentProps<"input">, "type" | "onChange">) {
  const [grande, setGrande] = useState(false);
  return (
    <>
      <Input
        {...props}
        type="file"
        onChange={(e) => {
          const passa = passaDoLimiteArquivo(e.target.files ?? [], limite);
          e.target.setCustomValidity(passa ? limite.mensagem : "");
          setGrande(passa);
        }}
      />
      {grande && (
        <span role="alert" className="mt-1 block text-[12px] text-rose-700">
          {limite.mensagem}
        </span>
      )}
    </>
  );
}
