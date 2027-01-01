#!/usr/bin/env python3
"""Atualiza data/*.json com os resultados oficiais das loterias.

Fontes, em ordem: API da Caixa, a mesma API pelo servidor do app no Cloud Run e, se falharem (desde 29/11/2026 a Caixa bloqueia os
servidores do GitHub com erro 403), duas APIs publicas que espelham os resultados da Caixa.
Os numeros das tres fontes foram conferidos e sao identicos.

Formato dos arquivos (compatível com o app):
  { "numero_do_concurso": ["01", "02", ...], ... }
Dupla Sena: 12 dezenas por concurso (6 do 1º sorteio + 6 do 2º).

Uso: python3 scripts/atualizar_resultados.py
Roda sozinho todo dia pelo GitHub Actions (.github/workflows/atualizar-resultados.yml).
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

# (nome, url do ultimo concurso, url de um concurso especifico)
FONTES = [
    ("Caixa", "https://servicebus2.caixa.gov.br/portaldeloterias/api/{jogo}",
     "https://servicebus2.caixa.gov.br/portaldeloterias/api/{jogo}/{n}"),
    # Mesma API oficial da Caixa, repassada pelo servidor do app no Cloud Run (Sao Paulo),
    # que a Caixa aceita. E a fonte oficial quando o GitHub e bloqueado.
    ("Caixa via Cloud Run", "https://bola-marcada-602280243063.southamerica-east1.run.app/caixa/{jogo}",
     "https://bola-marcada-602280243063.southamerica-east1.run.app/caixa/{jogo}/{n}"),
    ("guidi.dev.br", "https://api.guidi.dev.br/loteria/{jogo}/ultimo",
     "https://api.guidi.dev.br/loteria/{jogo}/{n}"),
    ("loteriascaixa-api", "https://loteriascaixa-api.herokuapp.com/api/{jogo}/latest",
     "https://loteriascaixa-api.herokuapp.com/api/{jogo}/{n}"),
]
JOGOS = {"lotofacil": 15, "megasena": 6, "duplasena": 12}
MAIOR = {"lotofacil": 25, "megasena": 60, "duplasena": 50}
_fora = set()  # fontes que falharam nesta execucao (nao tenta de novo)
PASTA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
HEADERS = {"User-Agent": "Mozilla/5.0 (atualizador-resultados)", "Accept": "application/json"}


def _baixar(url, tentativas=3):
    for i in range(tentativas):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=25) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403) or i == tentativas - 1:  # bloqueio: nao adianta insistir
                raise
        except Exception:  # noqa: BLE001
            if i == tentativas - 1:
                raise
        time.sleep(2 * (i + 1))


def dezenas(jogo, d):
    """Aceita o formato da Caixa/guidi (listaDezenas...) e o da loteriascaixa-api (dezenas)."""
    if d.get("listaDezenas"):
        ns = list(d["listaDezenas"])
        if jogo == "duplasena":
            ns += list(d.get("listaDezenasSegundoSorteio") or [])
    else:
        ns = list(d.get("dezenas") or d.get("dezenasSorteadasOrdemSorteio") or [])
    return [str(n).zfill(2) for n in ns]


def valido(jogo, ds):
    if len(ds) != JOGOS[jogo] or not all(1 <= int(x) <= MAIOR[jogo] for x in ds):
        return False
    partes = [ds[:6], ds[6:]] if jogo == "duplasena" else [ds]
    return all(len(set(p)) == len(p) for p in partes)


def buscar(jogo, numero=None):
    """Tenta cada fonte em ordem; devolve (numero, dezenas, nome_da_fonte)."""
    erros = []
    for nome, url_ult, url_n in FONTES:
        if nome in _fora:
            continue
        url = url_n.format(jogo=jogo, n=numero) if numero else url_ult.format(jogo=jogo)
        try:
            d = _baixar(url)
            num = int(d.get("numero") or d.get("concurso"))
            ds = dezenas(jogo, d)
            if numero and num != int(numero):
                raise ValueError(f"pediu {numero}, veio {num}")
            if not valido(jogo, ds):
                raise ValueError(f"dezenas invalidas: {ds}")
            return num, ds, nome, d
        except Exception as e:  # noqa: BLE001
            _fora.add(nome)
            erros.append(f"{nome}: {e}")
            print(f"  aviso: fonte {nome} falhou ({e}); tentando a proxima", file=sys.stderr)
    raise RuntimeError("todas as fontes falharam — " + " | ".join(erros))


def atualizar(jogo, qtd):
    caminho = os.path.join(PASTA, f"{jogo}.json")
    dados = {}
    if os.path.exists(caminho):
        with open(caminho, encoding="utf-8") as f:
            dados = json.load(f)
    ultimo_local = max(map(int, dados), default=0)
    ultimo, ds_ult, fonte, d_ult = buscar(jogo)
    fontes = {fonte}
    novos = 0
    try:
        for n in range(ultimo_local + 1, ultimo + 1):
            if n == ultimo:
                ds = ds_ult
            else:
                _, ds, f, _ = buscar(jogo, n)
                fontes.add(f)
                time.sleep(0.25)
            dados[str(n)] = ds
            novos += 1
    finally:  # salva o que conseguiu, mesmo se cair no meio
        _salvar(caminho, dados)
    print(f"{jogo}: {novos} novo(s), último concurso {ultimo}, total {len(dados)} (fonte: {', '.join(sorted(fontes))})")
    try:
        atualizar_premios(jogo, ultimo, d_ult)
    except Exception as e:  # noqa: BLE001 — premios sao extras; nao derrubam os resultados
        print(f"  aviso: premios de {jogo} nao atualizados ({e})", file=sys.stderr)
    return novos


PREMIOS_RECENTES = int(os.environ.get("PREMIOS_RECENTES", "10"))  # concursos recentes sem premio que tenta completar


def premios(jogo, d):
    """Valor do premio por acertos, no formato [{"6": valor, "5": valor, ...}] (Dupla: 1 dict por sorteio).
    Devolve None se a fonte ainda nao divulgou o rateio."""
    lista = d.get("listaRateioPremio") or d.get("premiacoes") or []
    if not lista:
        return None
    por = 2 if jogo == "duplasena" else 1
    out = [{} for _ in range(por)]
    for r in sorted(lista, key=lambda x: int(x.get("faixa") or 0)):
        desc = str(r.get("descricaoFaixa") or r.get("descricao") or "")
        num = "".join(ch for ch in desc.split(" ")[0] if ch.isdigit())
        if not num:
            continue
        i = 0
        if por == 2:
            i = 1 if int(r.get("faixa") or 0) > 4 else 0  # Caixa: faixas 1-4 = 1o sorteio, 5-8 = 2o
        out[i][num] = round(float(r.get("valorPremio") or 0), 2)
    return out if all(out) else None


def atualizar_premios(jogo, ultimo, d_ult):
    caminho = os.path.join(PASTA, f"premios_{jogo}.json")
    dados = {}
    if os.path.exists(caminho):
        with open(caminho, encoding="utf-8") as f:
            dados = json.load(f)
    novos = 0
    try:
        for n in range(ultimo, max(0, ultimo - PREMIOS_RECENTES), -1):
            if str(n) in dados:
                continue
            d = d_ult if n == ultimo else buscar(jogo, n)[3]
            p = premios(jogo, d)
            if p:
                dados[str(n)] = p
                novos += 1
            if n != ultimo:
                time.sleep(0.25)
    finally:
        _salvar(caminho, dados)
    print(f"  premios de {jogo}: {novos} novo(s), total {len(dados)}")


def _salvar(caminho, dados):
    ordenado = {k: dados[k] for k in sorted(dados, key=int)}
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(ordenado, f, separators=(",", ":"))


def main():
    os.makedirs(PASTA, exist_ok=True)
    erros = 0
    for jogo, qtd in JOGOS.items():
        try:
            atualizar(jogo, qtd)
        except Exception as e:  # noqa: BLE001
            erros += 1
            print(f"ERRO em {jogo}: {e}", file=sys.stderr)
    sys.exit(1 if erros == len(JOGOS) else 0)


if __name__ == "__main__":
    main()
