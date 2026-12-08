# Pinned Pi runtime. Pi has no permission prompts, so it runs only in here.
FROM node:22-bookworm-slim

ARG PI_VERSION=1.8.0

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates ripgrep jq \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g @earendil-works/pi-coding-agent@${PI_VERSION} \
 && npm cache clean --force

# Non-root user; no host credentials are mounted.
RUN useradd -m -s /bin/bash agent \
 && mkdir -p /work && chown agent:agent /work
USER agent
WORKDIR /work

ENTRYPOINT ["pi"]
