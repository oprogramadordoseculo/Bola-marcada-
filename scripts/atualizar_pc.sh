#!/bin/bash
# Atualiza os resultados das loterias a partir do PC (IP do Brasil, aceito pela Caixa)
# e envia para o GitHub. Roda pelo agendador do Linux (systemd --user):
#   ~/.config/systemd/user/bolamarcada-resultados.{service,timer}
# Usa uma copia propria do repositorio, separada da pasta de desenvolvimento.
set -uo pipefail
DIR="${BOLA_AUTO_DIR:-$HOME/.local/share/bolamarcada-auto}"
REPO="https://github.com/oprogramadordoseculo/Bola-marcada-.git"
GH=/snap/bin/gh

if [ ! -d "$DIR/.git" ]; then
  mkdir -p "$(dirname "$DIR")" && git clone -q "$REPO" "$DIR" || { echo "ERRO: nao consegui baixar o repositorio"; exit 1; }
fi
cd "$DIR" || exit 1
git config user.name "Atualizador (PC)"
git config user.email "oprogramadordoseculo@users.noreply.github.com"
# Login do GitHub pelo gh (caminho fixo, nao quebra quando o snap atualiza)
git config --local --unset-all credential.https://github.com.helper 2>/dev/null
git config --local --add credential.https://github.com.helper ""
git config --local --add credential.https://github.com.helper "!$GH auth git-credential"

for tentativa in 1 2 3; do
  git fetch -q origin && git reset -q --hard origin/main || { echo "ERRO: sem conexao com o GitHub"; sleep 60; continue; }
  python3 scripts/atualizar_resultados.py || { echo "ERRO: atualizador falhou"; exit 1; }
  if git diff --quiet -- data/; then echo "Nada novo."; exit 0; fi
  git add data/
  git commit -q -m "Resultados atualizados $(date +%Y-%m-%d) (PC)"
  if git push -q origin HEAD:main; then echo "Enviado para o GitHub."; exit 0; fi
  echo "Envio recusado (o GitHub pode ter atualizado ao mesmo tempo); tentando de novo..."
  sleep 20
done
echo "ERRO: nao consegui enviar depois de 3 tentativas"; exit 1
