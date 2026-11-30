// Rotinas automáticas da spec 08. A agenda (src/lib/agenda) registra o que esta função devolver.
// Os serviços são importados só na hora de rodar, para a agenda não carregar tudo ao subir.
import type { Rotina } from "@/lib/agenda";

export function rotinasContabilidade(env: Record<string, string | undefined> = process.env): Rotina[] {
  const lista: Rotina[] = [
    {
      chave: "lancamentos:recorrentes",
      titulo: "Gerar lançamentos manuais recorrentes",
      rodar: async () => {
        const r = await (await import("./lancamentos-recorrentes")).gerarRecorrentes();
        if (r.erros.length) throw new Error(`${r.criados} lançamento(s) gerado(s); falhas: ${r.erros.join(" · ")}`);
        return `${r.criados} lançamento(s) gerado(s).`;
      },
    },
  ];
  if (env.IMAP_URL) {
    lista.push({
      chave: "documentos:email",
      titulo: "Ler anexos do e-mail para a caixa de documentos",
      rodar: async () => (await import("./email-entrada")).lerCaixaDeEmail(env.IMAP_URL),
    });
  }
  return lista;
}
