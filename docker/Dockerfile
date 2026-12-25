# OpenCode server untuk host cloud (Railway / Fly.io / VPS).
# Ini adalah "Vercel-upstream" versi persisten: Vercel gateway menunjuk ke sini.
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl ca-certificates git unzip \
    && rm -rf /var/lib/apt/lists/*

# Install OpenCode 2 (glibc x64)
RUN curl -fsSL https://opencode.ai/v2/install | bash \
    && cp ~/.opencode/bin/opencode /usr/local/bin/opencode \
    && chmod +x /usr/local/bin/opencode \
    && opencode --version

WORKDIR /workspace
EXPOSE 4096

# Wajib: OPENCODE_SERVER_PASSWORD (dan opsional OPENCODE_SERVER_USERNAME)
# Provider keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, dll) juga lewat env.
CMD ["opencode", "serve", "--hostname", "0.0.0.0", "--port", "4096"]
