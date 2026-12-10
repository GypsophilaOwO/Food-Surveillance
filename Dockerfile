FROM maven:3.9.9-eclipse-temurin-17 AS builder
WORKDIR /build

COPY pom.xml .
RUN mvn dependency:go-offline -B

COPY src ./src
RUN mvn package -DskipTests -B

FROM eclipse-temurin:17-jre
WORKDIR /app

RUN mkdir -p /app/uploads /app/logs /app/dl_service/artifacts /app/dl_service/data/external/gb2760_ref
COPY --from=builder /build/target/*.jar app.jar
COPY dl_service/artifacts/*.json /app/dl_service/artifacts/
COPY dl_service/data/cn_en_auto_dict.json /app/dl_service/data/cn_en_auto_dict.json
COPY dl_service/data/external/gb2760_ref/common_diseases.json /app/dl_service/data/external/gb2760_ref/common_diseases.json

EXPOSE 8088

ENTRYPOINT ["java", "-Djava.security.egd=file:/dev/./urandom", "-jar", "app.jar"]
