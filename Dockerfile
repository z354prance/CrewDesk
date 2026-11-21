# CrewDesk: no npm dependencies; uses Node's built-in SQLite.
# The image also carries two helpers that run as their own processes next to CrewDesk, only while an admin turns them
# on (Storage & backups): Chromium for Website snapshots (helper/snapshot) and ClamAV for Files virus scanning.
# Build without them (a smaller image, e.g. for a machine with little memory): docker compose build --build-arg EXTRAS=no
FROM node:24-alpine
ARG EXTRAS=yes
# A new value makes Docker fetch the packages again instead of reusing its cached copy, so a rebuild picks up the newest
# ClamAV, Chromium and security fixes in this Alpine release. The install script passes the day's date; build with --pull
# too, so the base image itself is refreshed.
ARG PKG_REFRESH=none
RUN echo "packages as of $PKG_REFRESH" && apk upgrade --no-cache && \
    if [ "$EXTRAS" = "yes" ]; then \
      apk add --no-cache chromium nss freetype harfbuzz ttf-freefont font-noto-emoji clamav clamav-daemon freshclam ; \
    fi
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data KEY_DIR=/keys
WORKDIR /app
COPY server/ ./server/
COPY helper/ ./helper/
# /keys holds the encryption key (Storage & backups › Encryption). It must be a volume of its own, apart from /data;
# CrewDesk refuses to make a key there otherwise, so it's not declared a VOLUME here (an unnamed one is easy to lose).
RUN mkdir -p /data /keys && chown node:node /data /keys && chmod 700 /keys
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "--no-warnings", "server/server.js"]
