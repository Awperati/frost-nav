FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV AUTH_DATA=/data
USER node
CMD ["node", "src/server.ts"]
