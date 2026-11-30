// fiscal-reforma (A9): o perfil fiscal do compose e os Dockerfiles das calculadoras da Receita
// conferidos como texto, sem YAML nem Docker — os arquivos são lidos e o texto é verificado direto.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "..");
const compose = readFileSync(path.join(RAIZ, "docker-compose.yml"), "utf8");
const regular = readFileSync(path.join(RAIZ, "docker", "fiscal", "regular.Dockerfile"), "utf8");
const simples = readFileSync(path.join(RAIZ, "docker", "fiscal", "simples.Dockerfile"), "utf8");
const notice = readFileSync(path.join(RAIZ, "NOTICE"), "utf8");
const exemploEnv = readFileSync(path.join(RAIZ, "docker", "exemplo.env"), "utf8");
const readme = readFileSync(path.join(RAIZ, "README.md"), "utf8");

function servico(nome: string): string {
  const inicio = compose.indexOf(`  ${nome}:`);
  expect(inicio, `serviço ${nome} no compose`).toBeGreaterThan(-1);
  const proximo = /\n  [a-z-]+:/.exec(compose.slice(inicio + 1));
  return proximo ? compose.slice(inicio, inicio + 1 + (proximo.index ?? 0)) : compose.slice(inicio);
}

describe("perfil fiscal do docker-compose.yml", () => {
  it("calc-regular e calc-simples ficam no perfil fiscal, com build e sem portas", () => {
    for (const nome of ["calc-regular", "calc-simples"]) {
      const s = servico(nome);
      expect(s).toContain('profiles: ["fiscal"]');
      expect(s).toMatch(/build:/);
      expect(s).not.toMatch(/^\s*ports:/m);
    }
  });

  it("cada serviço aponta para o Dockerfile próprio", () => {
    expect(servico("calc-regular")).toContain("regular.Dockerfile");
    expect(servico("calc-simples")).toContain("simples.Dockerfile");
  });

  it("o app recebe CALCULADORA_URL e CALCULADORA_SN_URL do ambiente", () => {
    const app = servico("app");
    expect(app).toContain("CALCULADORA_URL: ${CALCULADORA_URL:-}");
    expect(app).toContain("CALCULADORA_SN_URL: ${CALCULADORA_SN_URL:-}");
  });
});

describe("Dockerfiles das calculadoras", () => {
  it("build com maven:3.9-eclipse-temurin-25, tag fixada e git clone --depth 1", () => {
    expect(regular).toContain("FROM maven:3.9-eclipse-temurin-25 AS build");
    expect(regular).toContain("ARG VERSAO=1.7.2");
    expect(regular).toContain("git clone --depth 1 --branch $VERSAO https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git");
    // O Simples não tem flyway: o banco (regular) vem de um estágio próprio.
    expect(simples).toContain("FROM maven:3.9-eclipse-temurin-25 AS banco");
    expect(simples).toContain("ARG VERSAO_REGULAR=1.7.2");
    expect(simples).toContain("FROM maven:3.9-eclipse-temurin-25 AS build");
    expect(simples).toContain("ARG VERSAO=1.0.2");
    expect(simples).toContain("git clone --depth 1 --branch $VERSAO https://github.com/ReceitaFederal/calculadora-rtc-simples-nacional.git");
  });

  it("roda flyway:migrate e package --batch-mode (flyway só no regular)", () => {
    const flywayRegular = regular.indexOf("mkdir -p calculadora/db && mvn flyway:migrate -Dflyway.configFiles=./flyway/flyway-pro.conf --batch-mode");
    const pkgRegular = regular.indexOf("mvn -DskipTests package --batch-mode");
    expect(flywayRegular).toBeGreaterThan(-1);
    expect(pkgRegular).toBeGreaterThan(flywayRegular);
    expect(simples).toContain("mkdir -p calculadora/db && mvn flyway:migrate -Dflyway.configFiles=./flyway/flyway-pro.conf --batch-mode");
    const pkgSimples = simples.indexOf("mvn -DskipTests package --batch-mode");
    expect(pkgSimples).toBeGreaterThan(-1);
    expect(simples).not.toContain("./mvnw");
    expect(regular).not.toContain("./mvnw");
  });

  it("runner eclipse-temurin:25-jre, sem root, perfil offline, base em calculadora/db/ e LICENSE em /licencas/", () => {
    for (const d of [regular, simples]) {
      expect(d).toContain("FROM eclipse-temurin:25-jre");
      const posUser = d.indexOf("USER calculadora");
      expect(posUser).toBeGreaterThan(-1);
      expect(posUser).toBeGreaterThan(d.indexOf("COPY --from=build"));
      expect(d).toContain("--spring.profiles.active=offline");
      expect(d).toContain("--chown=calculadora /src/calculadora/db ./calculadora/db");
      expect(d).toContain("/licencas/");
    }
    // O banco do Simples vem do estágio do regime regular.
    expect(simples).toContain("COPY --from=banco --chown=calculadora /src/calculadora/db ./calculadora/db");
  });
});

describe("NOTICE e documentação", () => {
  it("o NOTICE credita os dois repositórios da Receita (MIT)", () => {
    expect(notice).toContain("https://github.com/ReceitaFederal/calculadora-rtc-regime-regular");
    expect(notice).toContain("https://github.com/ReceitaFederal/calculadora-rtc-simples-nacional");
    expect(notice.toLowerCase()).toContain("mit");
  });

  it("o exemplo.env traz o bloco Reforma tributária com as URLs dos serviços", () => {
    expect(exemploEnv).toContain("CALCULADORA_URL");
    expect(exemploEnv).toContain("CALCULADORA_SN_URL");
    expect(exemploEnv).toContain("http://calc-regular:8080/api");
    expect(exemploEnv).toContain("http://calc-simples:8082/api");
  });

  it("o README explica o perfil fiscal, a atualização e a instalação npm com URL externa", () => {
    expect(readme).toContain("Reforma tributária (opcional)");
    expect(readme).toContain("docker compose --profile fiscal up -d");
    expect(readme).toContain("--no-cache calc-regular calc-simples");
    expect(readme).toContain("URL externa");
  });
});
