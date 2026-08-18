FROM node:24-alpine

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY README.md ./

RUN mkdir -p /app/data

ENV PORT=8788
ENV DATABASE_PATH=/app/data/webhook-hub.db

EXPOSE 8788
CMD ["node", "--no-warnings", "src/server.js"]
