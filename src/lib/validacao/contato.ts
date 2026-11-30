// Validação do contato, compartilhada entre a tela (src/app/acoes/cadastros.ts) e a API (/api/v1).
import { z } from "zod";
import { lim } from "@/lib/limites";

export const contactSchema = z.object({
  name: z.string().max(...lim("nome", "Nome")).min(2, "Informe o nome do contato."),
  email: z.union([z.literal(""), z.string().max(...lim("email", "E-mail")).email("E-mail inválido.")]),
});
