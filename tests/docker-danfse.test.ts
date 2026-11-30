// nfse-emissao (A10): serviço DANFSe no perfil fiscal do compose, exemplo.env, NOTICE e README
// conferidos como texto, sem YAML nem Docker — os arquivos são lidos e o texto é verificado direto.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const compose = readFileSync(path.join(RAIZ, "docker-compose.yml"), "utf8");
const notice = readFileSync(path.join(RAIZ, "NOTICE"), "utf8");
const exemploEnv = readFileSync(path.join(RAIZ, "docker", "exemplo.env"), "utf8");
const readme = readFileSync(path.join(RAIZ, "README.md"), "utf8");

function servico(nome: string): string {
  const inicio = compose.indexOf(`  ${nome}:`);
  expect(inicio, `serviço ${nome} no compose`).toBeGreaterThan(-1);
  const proximo = /\n  [a-z-]+:/.exec(compose.slice(inicio + 1));
  return proximo ? compose.slice(inicio, inicio + 1 + (proximo.index ?? 0)) : compose.slice(inicio);
}

describe("serviço danfse no docker-compose.yml (A10)", () => {
  it("danfse fica no perfil fiscal, com build da tag 1.0.0, SERVER_PORT 8080 e sem portas", () => {
    const s = servico("danfse");
    expect(s).toContain('profiles: ["fiscal"]');
    expect(s).toMatch(/build:/);
    expect(s).toContain("https://github.com/ReceitaFederal/calculadora-rtc-gerador-danfse.git#1.0.0");
    expect(s).toMatch(/SERVER_PORT:\s*8080/);
    expect(s).not.toMatch(/^\s*ports:/m);
  });

  it("o serviço app recebe DANFSE_URL do ambiente", () => {
    const app = servico("app");
    expect(app).toContain("DANFSE_URL: ${DANFSE_URL:-}");
  });
});

describe("exemplo.env, NOTICE e README (A10)", () => {
  it("o exemplo.env traz DANFSE_URL=http://danfse:8080 no bloco da reforma", () => {
    const blocoReforma = exemploEnv.slice(exemploEnv.indexOf("Reforma tributária"));
    expect(blocoReforma).toContain("DANFSE_URL");
    expect(blocoReforma).toContain("http://danfse:8080");
  });

  it("o NOTICE credita o gerador de DANFSe da Receita Federal (tag 1.0.0, MIT)", () => {
    expect(notice).toContain("https://github.com/ReceitaFederal/calculadora-rtc-gerador-danfse");
    expect(notice).toContain("1.0.0");
    expect(notice.toLowerCase()).toContain("mit");
  });

  it("o README traz a seção Nota fiscal de serviço (NFS-e) com Focus, Asaas, homologação, perfil fiscal e prazo de cancelamento", () => {
    expect(readme).toContain("Nota fiscal de serviço (NFS-e)");
    const secao = readme.slice(readme.indexOf("Nota fiscal de serviço (NFS-e)"));
    expect(secao).toContain("Focus");
    expect(secao).toContain("Asaas");
    expect(secao.toLowerCase()).toContain("homologação");
    expect(secao).toContain("fiscal");
    expect(secao.toLowerCase()).toContain("cancelamento");
    expect(secao.toLowerCase()).toContain("município");
  });
});
