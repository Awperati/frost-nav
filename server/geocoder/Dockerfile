FROM node:24-alpine
WORKDIR /app
COPY src ./src
ENV GEOCODE_DB=/data/geocode.db
USER node
CMD ["node", "src/server.ts"]
