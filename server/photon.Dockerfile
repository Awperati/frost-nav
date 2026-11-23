FROM eclipse-temurin:21-jre
RUN apt-get update && apt-get install -y --no-install-recommends zstd && rm -rf /var/lib/apt/lists/*
COPY photon-1.3.0.jar /photon/photon.jar
WORKDIR /photon
EXPOSE 2322
