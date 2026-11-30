# Calculadora oficial da reforma tributária (Simples Nacional), da Receita Federal.
# Licença MIT. O banco vem dos scripts do regime regular (README do Simples).
FROM maven:3.9-eclipse-temurin-25 AS banco
ARG VERSAO_REGULAR=1.7.2
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git clone --depth 1 --branch $VERSAO_REGULAR https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git .
RUN mkdir -p calculadora/db && mvn flyway:migrate -Dflyway.configFiles=./flyway/flyway-pro.conf --batch-mode

FROM maven:3.9-eclipse-temurin-25 AS build
ARG VERSAO=1.0.2
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git clone --depth 1 --branch $VERSAO https://github.com/ReceitaFederal/calculadora-rtc-simples-nacional.git .
RUN mvn -DskipTests package --batch-mode

FROM eclipse-temurin:25-jre
WORKDIR /calculadora
RUN useradd --system --create-home --home-dir /calculadora calculadora
COPY --from=build /src/target/*.jar app.jar
COPY --from=banco --chown=calculadora /src/calculadora/db ./calculadora/db
COPY --from=build /src/LICENSE /licencas/calculadora-rtc-simples-nacional-LICENSE
USER calculadora
EXPOSE 8082
ENTRYPOINT ["java", "-jar", "app.jar", "--spring.profiles.active=offline"]
