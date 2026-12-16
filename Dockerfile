FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build:vps

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN mkdir -m 700 /data /backups && chown node:node /data /backups
COPY --from=build /app/dist-vps ./dist-vps
# Only the VPS Telegram transport needs a runtime package (no dependencies).
COPY --from=build /app/node_modules/undici ./node_modules/undici
COPY package.json ./
COPY src/server ./src/server
COPY migrations ./migrations
COPY vps ./vps
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=4 CMD ["node","vps/manage.mjs","health"]
CMD ["node","vps/server.mjs"]
