# Dude: one small Node.js server. Data is kept in /data (a Docker volume).
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data APP_DIR=/app/app
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server/ server/
COPY app/ app/
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server/server.js"]
