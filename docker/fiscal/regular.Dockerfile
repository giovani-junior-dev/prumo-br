# Calculadora oficial da reforma tributária (regime regular de IBS e CBS), da Receita Federal.
# Licença MIT — veja o NOTICE na raiz. Base fixa na tag 1.7.2 pelo ARG VERSAO.
FROM maven:3.9-eclipse-temurin-25 AS build
ARG VERSAO=1.7.2
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git clone --depth 1 --branch $VERSAO https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git .
# A migração cria a base H2 usada no perfil offline, em calculadora/db/.
RUN mkdir -p calculadora/db && mvn flyway:migrate -Dflyway.configFiles=./flyway/flyway-pro.conf --batch-mode
RUN mvn -DskipTests package --batch-mode

FROM eclipse-temurin:25-jre
WORKDIR /calculadora
RUN useradd --system --create-home --home-dir /calculadora calculadora
COPY --from=build /src/target/*.jar app.jar
COPY --from=build --chown=calculadora /src/calculadora/db ./calculadora/db
COPY --from=build /src/LICENSE /licencas/calculadora-rtc-regime-regular-LICENSE
USER calculadora
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar", "--spring.profiles.active=offline"]
