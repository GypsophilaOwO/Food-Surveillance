FROM maven:3.9.9-eclipse-temurin-17 AS builder
WORKDIR /build

COPY pom.xml .
COPY src/main ./src/main
RUN --mount=type=cache,target=/root/.m2/repository \
    mvn -B -ntp -Dmaven.test.skip=true package

FROM eclipse-temurin:17-jre
WORKDIR /app

RUN mkdir -p /app/uploads /app/logs /app/dl_service/artifacts /app/dl_service/data/external/gb2760_ref
COPY --from=builder /build/target/*.jar app.jar
COPY dl_service/artifacts/*_metrics.json dl_service/artifacts/external_audit_*.json /app/dl_service/artifacts/
COPY dl_service/data/cn_en_auto_dict.json /app/dl_service/data/cn_en_auto_dict.json
COPY dl_service/data/external/gb2760_ref/common_diseases.json /app/dl_service/data/external/gb2760_ref/common_diseases.json

EXPOSE 8088
HEALTHCHECK --interval=10s --timeout=6s --start-period=45s --retries=6 \
  CMD curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:8088/api/ready || exit 1

ENTRYPOINT ["java", "-Djava.security.egd=file:/dev/./urandom", "-jar", "app.jar"]
