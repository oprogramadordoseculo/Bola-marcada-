#!/bin/bash
# Publica o servidor (pasta server/) no Google Cloud Run, em Sao Paulo. Rodar no PC do dono:
#   bash scripts/deploy_cloudrun.sh
# Usa a conta de servico do Firebase (sem chave: identidade do proprio projeto).
set -euo pipefail
cd "$(dirname "$0")/../server"
gcloud run deploy bola-marcada --source . \
  --project bolamarcada-2026 --region southamerica-east1 --allow-unauthenticated \
  --service-account firebase-adminsdk-fbsvc@bolamarcada-2026.iam.gserviceaccount.com \
  --set-env-vars ORIGENS=https://oprogramadordoseculo.github.io \
  --memory 512Mi --cpu 1 --min-instances 0 --max-instances 3 --timeout 120 --quiet
curl -s https://bola-marcada-602280243063.southamerica-east1.run.app/saude; echo
