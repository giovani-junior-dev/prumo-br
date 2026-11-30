import { describe, expect, it } from "vitest";
import config from "../next.config";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";

// Revisão da spec 14 (F1, R33): o corpo da server action precisa caber um CSV no limite mais o envelope
// multipart; senão o Next recusa (413) antes do acao() e a tela não mostra "Arquivo maior que 5 MB.".
const bytes = (v: string) => Number.parseFloat(v) * 1024 ** ({ kb: 1, mb: 2 } as Record<string, number>)[v.replace(/[\d.]/g, "").toLowerCase()];

describe("limite do corpo das server actions", () => {
  it("é maior que todo limite de envio (CSV, extrato, retornos, caixa), para a checagem da action responder", () => {
    const corpo = bytes(String(config.experimental?.serverActions?.bodySizeLimit));
    expect(Math.max(...Object.values(LIMITES_ARQUIVO).map((l) => l.bytes))).toBeLessThan(corpo);
  });
});
