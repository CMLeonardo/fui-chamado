#!/bin/bash
# Envia uma chamada FICTÍCIA à API da demonstração. Uso, dentro da EC2:
#   sudo bash /opt/fui-chamado/infra/aws/dados-ficticios.sh
set -euo pipefail

ENV_FILE="${ENV_FILE:-$(dirname "$0")/../../.env}"
API="${API:-http://127.0.0.1:8787}"

# Nunca rode contra produção.
grep -qx 'ENVIRONMENT=demo' "$ENV_FILE" || { echo "Só roda com ENVIRONMENT=demo." >&2; exit 1; }
TOKEN=$(sed -n 's/^COLLECTOR_TOKEN=//p' "$ENV_FILE")

RUN="demo-$(date -u +%Y%m%d%H%M%S)"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
DEADLINE=$(date -u -d '+7 days' +%Y-%m-%d)

# O token vai por stdin para não aparecer na lista de processos.
report() {
  printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
    curl -fsS -K - -H 'Content-Type: application/json' -d "$1" "$API/internal/reports"
  echo
}

# Linha de base vazia; a chamada seguinte já conta como nova.
report '{"status":"ok","runId":"'"$RUN"'-base","universityId":"ufmg","checkedAt":"'"$NOW"'","calls":[]}'
report '{"status":"ok","runId":"'"$RUN"'","universityId":"ufmg","checkedAt":"'"$NOW"'","calls":[{
  "externalId":"'"$RUN"'","edition":'"$(date -u +%Y)"',"callNumber":null,
  "title":"FICTICIO - chamada de demonstracao","publishedAt":null,
  "deadline":{"date":"'"$DEADLINE"'","time":"17:00","confidence":"high"},
  "sourceUrl":"https://example.com/","documentUrl":null,"documentSha256":null}]}'
