FROM rust:1-slim-bookworm AS build
WORKDIR /src
# aws-lc (TLS and signatures) and SQLite are compiled from C.
RUN apt-get update && apt-get install -y --no-install-recommends gcc g++ make cmake && rm -rf /var/lib/apt/lists/*
COPY db/schema.sql db/schema.sql
COPY db/migrations db/migrations
COPY server server
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/src/server/target \
    cargo build --release --locked --manifest-path server/Cargo.toml \
    && cp server/target/release/planary /planary

FROM debian:bookworm-slim
ENV API_HOST=0.0.0.0 \
    API_PORT=3000 \
    PLANARY_DB_PATH=/data/planary.db \
    ERROR_LOG_DIR=/data/logs \
    PLANARY_WEB_ROOT=/app
RUN mkdir /data && chown 1000:1000 /data
COPY --from=build /planary /usr/local/bin/planary
WORKDIR /app
COPY index.html manifest.json sw.js favicon.ico icon.svg ./
COPY redesign redesign
COPY site site
COPY icons icons
COPY assets assets
# The files in the volume belong to this uid.
USER 1000:1000
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["planary", "healthcheck"]

# The server ends cleanly on SIGTERM, also as PID 1.
CMD ["planary"]
