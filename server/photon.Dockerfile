FROM eclipse-temurin:21-jre
ADD https://github.com/komoot/photon/releases/download/1.3.0/photon-1.3.0.jar /photon/photon.jar
WORKDIR /photon
EXPOSE 2322
