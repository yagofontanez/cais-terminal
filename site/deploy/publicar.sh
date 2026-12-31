#!/usr/bin/env bash
# Publica a página: ./deploy/publicar.sh (só os arquivos) ou ./deploy/publicar.sh endereco (também o Caddy)
set -euo pipefail
cd "$(dirname "$0")/.."
VPS=${VPS:-polyflow-vps} PASTA=cais SITES=seo-builder/app/deploy/caddy

pnpm build
ssh "$VPS" "mkdir -p $PASTA/web"
rsync -a deploy/docker-compose.yml deploy/web.conf "$VPS:$PASTA/"
# O index.html vai por último e o que é velho sai depois: ninguém pega a página pela metade
rsync -a --exclude index.html dist/ "$VPS:$PASTA/web/"
rsync -a --delete-after dist/ "$VPS:$PASTA/web/"
ssh "$VPS" "cd $PASTA && docker compose up -d --quiet-pull"

if [ "${1:-}" = endereco ]; then
  rsync -a --chmod=F644 deploy/cais.caddy "$VPS:$SITES/"
  # Com erro no arquivo, ele sai, para não derrubar os outros sites quando o Caddy reiniciar
  ssh "$VPS" "docker exec edge-caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 \
    && docker exec edge-caddy caddy reload --config /etc/caddy/Caddyfile \
    || { rm $SITES/cais.caddy; echo 'O Caddy recusou o endereço; nada mudou nos outros sites.'; exit 1; }"
fi
echo "Pronto."
