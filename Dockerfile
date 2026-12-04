# syntax=docker/dockerfile:1

# ---- build ---------------------------------------------------------------------------------------
FROM maven:3.10.0-eclipse-temurin-21-alpine AS build
WORKDIR /build
COPY pom.xml .
COPY src src
# The Maven repository is a build cache, not part of any layer. Tests need Docker and run in CI, not here.
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp package -Dmaven.test.skip=true


# --- split the jar into layers for faster rebuilds and smaller image size
FROM eclipse-temurin:21-jre-alpine AS layers
WORKDIR /layers
COPY --from=build /build/target/bidtix-backend-*.jar app.jar
RUN java -Djarmode=tools -jar app.jar extract --layers --destination extracted


# ---- run -----------------------------------------------------------------------------------------
FROM eclipse-temurin:21-jre-alpine AS runtime
RUN addgroup --system app && adduser --system --ingroup app bidtix
WORKDIR /app
COPY --from=layers /layers/extracted/dependencies/ ./
COPY --from=layers /layers/extracted/spring-boot-loader/ ./
COPY --from=layers /layers/extracted/snapshot-dependencies/ ./
COPY --from=layers /layers/extracted/application/ ./
USER bidtix

HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=3 \
    CMD wget -q -O /dev/null http://localhost:8080/actuator/health || exit 1

EXPOSE 8080
# The heap follows the container's memory limit. Configuration (database, Redis, JWT keys, VNPAY) comes from the environment.
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "app.jar"]
