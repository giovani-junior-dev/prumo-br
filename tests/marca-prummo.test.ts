// Marca visível Prummo (spec marca-prummo): textos novos nos arquivos da tabela,
// internos preservados e "prummo" rejeitado como senha comum.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PALAVRAS_COMUNS, senhaFraca } from "@/lib/forca-senha";

const ler = (rel: string) => readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("marca prummo", () => {
  it("logo mostra prummo", () => {
    expect(ler("src/components/shell/logo.tsx")).toContain('font-semibold tracking-tight">prummo</span>');
  });

  it("título da aba é Prummo Financeiro", () => {
    expect(ler("src/app/layout.tsx")).toContain('default: "Prummo Financeiro"');
    expect(ler("src/app/layout.tsx")).toContain('template: "%s · Prummo Financeiro"');
  });

  it("tela de instalação fala em Prummo", () => {
    expect(ler("src/app/instalar/page.tsx")).toContain("começar a usar o Prummo.");
  });

  it("assunto do e-mail de convite é Prummo", () => {
    expect(ler("src/lib/email/modelos.ts")).toContain("Convite para acessar o Prummo · {empresa}");
  });

  it("assunto do e-mail de teste é Prummo", () => {
    expect(ler("src/lib/email/index.ts")).toContain("Teste de envio do Prummo");
  });

  it("bloco de instalação imprime Prummo: primeiro acesso", () => {
    expect(ler("src/lib/servicos/instalacao.ts")).toContain("====== Prummo: primeiro acesso ======");
  });

  it("internos preservados: cofre com sal prumo e webhooks com X-Prumo-*", () => {
    expect(ler("src/lib/cofre.ts")).toContain('Buffer.from("prumo")');
    expect(ler("src/lib/webhooks.ts")).toContain('"X-Prumo-Assinatura"');
  });

  it("prumo e prummo são senhas comuns rejeitadas", () => {
    expect(PALAVRAS_COMUNS as readonly string[]).toContain("prumo");
    expect(PALAVRAS_COMUNS as readonly string[]).toContain("prummo");
    expect(senhaFraca("prummo")).toBe("Essa senha é muito comum. Escolha outra.");
  });
});
