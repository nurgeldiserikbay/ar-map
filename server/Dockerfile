# Staging image. Direct dependencies pinned; lockfile/base digest release gate.
FROM node:22-bookworm-slim
WORKDIR /app/server
COPY server/package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server/src ./src
COPY contracts /app/contracts
ENV NODE_ENV=production
USER node
EXPOSE 8080 8081
CMD ["node","src/main.mjs"]
