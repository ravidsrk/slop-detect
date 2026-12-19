FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS builder

WORKDIR /app

RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund \
    slop-detect-mcp@0.9.2

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

LABEL org.opencontainers.image.source="https://github.com/ravidsrk/slop-detect"
LABEL org.opencontainers.image.description="Slop Detector MCP server — scan landing pages across design, copy, DESIGN.md compliance, craft floor, and AEO eligibility."
LABEL org.opencontainers.image.licenses="MIT"

WORKDIR /app
COPY --from=builder --chown=node:node /app/node_modules /app/node_modules
ENV PATH="/app/node_modules/.bin:$PATH"

USER node

ENTRYPOINT ["slop-detect-mcp"]
