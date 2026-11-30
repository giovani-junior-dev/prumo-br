// Critério único de endereço de e-mail: o da caixa de saída (enfileirar). O importador de contatos usa o
// mesmo, para não aceitar um endereço que a cobrança depois não consegue enviar (spec 14, R18).
import { z } from "zod";
import { lim } from "@/lib/limites";

export const emailValido = (e: string) => z.string().max(...lim("email", "E-mail")).email().safeParse(e.trim()).success;
