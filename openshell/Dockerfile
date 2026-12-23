# Sandbox image for Shopkeeper's Copilot assistants (OpenClaw tools run inside it under OpenShell).
# Build from the repo root:  docker build -f openshell/Dockerfile -t shopkeepers-copilot-sandbox:latest .
FROM nvcr.io/nvidia/base/ubuntu:24.04
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends curl ca-certificates jq python3 \
 && rm -rf /var/lib/apt/lists/*
COPY openshell/cardctl /usr/local/bin/cardctl
COPY openshell/shopctl /usr/local/bin/shopctl
COPY skills /opt/shopkeeper/skills
RUN chmod -R a+rX /opt/shopkeeper/skills && chmod 0755 /usr/local/bin/cardctl /usr/local/bin/shopctl && mkdir -p /sandbox && chown 1000:1000 /sandbox
WORKDIR /sandbox
USER 1000:1000
