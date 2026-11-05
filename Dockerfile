# Crewdesk: no npm dependencies; uses Node's built-in SQLite.
# The image also carries two helpers that run as their own processes next to Crewdesk, only while an admin turns them
# on (Storage & backups): Chromium for Website snapshots (helper/snapshot) and ClamAV for Files virus scanning.
# Build without them (a smaller image, e.g. for a machine with little memory): docker compose build --build-arg EXTRAS=no
FROM node:24-alpine
ARG EXTRAS=yes
RUN if [ "$EXTRAS" = "yes" ]; then \
      apk add --no-cache chromium nss freetype harfbuzz ttf-freefont font-noto-emoji clamav clamav-daemon freshclam ; \
    fi
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
WORKDIR /app
COPY server/ ./server/
COPY helper/ ./helper/
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "--no-warnings", "server/server.js"]
