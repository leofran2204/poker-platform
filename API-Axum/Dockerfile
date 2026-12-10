# Stage 1: Build the binary (com cache de dependências)
FROM rust:1.100.1-bookworm@sha256:e8e9a26557403bec5a37ba8b0c3f57ec0992f984ade7dee820071ab418a86b85 AS builder

WORKDIR /app

# ─── Camada de dependências (efeito cargo-chef, sem imagem nova) ───
# Copia SÓ manifests + lockfile e compila as dependências uma vez.
# Essa camada só invalida quando Cargo.toml/lock mudam; edição em .rs
# recompila apenas poker-engine + poker-api (~1min em vez de ~10min).
COPY Motor-Rust/Cargo.toml ./Motor-Rust/Cargo.toml
COPY API-Axum/Cargo.toml ./API-Axum/Cargo.toml
COPY API-Axum/Cargo.lock ./API-Axum/Cargo.lock

# Esqueleto mínimo com os mesmos targets dos crates reais
# (API: lib + bin poker-api; Motor: lib como dependência).
RUN mkdir -p Motor-Rust/src API-Axum/src \
    && touch Motor-Rust/src/lib.rs \
    && touch API-Axum/src/lib.rs \
    && printf 'fn main() {}\n' > API-Axum/src/main.rs \
    && find /app -name "rust-toolchain*" -delete \
    && cd /app/API-Axum && cargo build --release --locked

# ─── Código real (invalida só esta camada em diante) ───
# Copia os diretórios necessários do workspace
COPY Motor-Rust ./Motor-Rust
COPY API-Axum ./API-Axum
COPY Frontend-Web/src/data/courseTraining.json ./Frontend-Web/src/data/courseTraining.json
COPY Frontend-Web/src/data/courseContent.json ./Frontend-Web/src/data/courseContent.json

# Compila a API em modo release
WORKDIR /app/API-Axum

# Remove qualquer arquivo de toolchain que possa estar nos subdiretórios copiados
# ATENÇÃO: o COPY preserva o mtime original dos fontes (mais antigo que os
# artefatos do esqueleto), então o `touch` abaixo é obrigatório — sem ele o
# cargo considera tudo "fresco" e a imagem sai com o binário dummy do esqueleto.
# O `test` no final falha o build em vez de publicar imagem quebrada em silêncio.
RUN find /app -name "rust-toolchain*" -delete \
    && find /app/Motor-Rust/src /app/API-Axum/src -name "*.rs" -exec touch {} + \
    && cargo build --release --locked \
    && test $(stat -c%s /app/API-Axum/target/release/poker-api) -gt 1000000

# Stage 2: Imagem final leve e blindada (Hardened Non-Root Container)
FROM debian:bookworm-slim@sha256:abd67ffcfa541b485a3dff59865ab629aa048a6c613e639d36e7456b0b229241

# Cria usuário não-privilegiado dedicado
RUN groupadd -g 10001 appgroup && \
    useradd -u 10001 -g appgroup -s /sbin/nologin -M appuser

WORKDIR /app

# Certificados TLS + curl (somente healthcheck Compose em loopback 127.0.0.1)
# Refresh this value when Debian security updates invalidate the cached apt layer.
ARG SECURITY_REFRESH=2026-12-09
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpcre2-8-0)" ge '10.42-1+deb12u2' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' perl-base)" ge '5.36.0-7+deb12u4' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpam-modules)" ge '1.5.2-6+deb12u3' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.4+dfsg2-5+deb12u1' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libmount1)" ge '2.38.1-5+deb12u4' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc-bin)" ge '2.36-9+deb12u15' \
    && rm -rf /var/lib/apt/lists/*

# Copia o binário e as migrations garantindo permissão para o usuário appuser
COPY --from=builder --chown=appuser:appgroup /app/API-Axum/target/release/poker-api /app/poker-api
COPY --from=builder --chown=appuser:appgroup /app/API-Axum/migrations /app/migrations

# Muda para o usuário não-privilegiado (Hardening OWASP Container Security)
USER 10001:10001

EXPOSE 3000

CMD ["/app/poker-api"]
