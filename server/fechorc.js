// Fechamento matematico POR ORCAMENTO com grupos de dezenas favoritas (Mega-Sena e Dupla Sena).
//
// Ideia: escolher um grupo de favoritas (35 na Mega, 30 na Dupla) por criterios estatisticos do
// historico e montar jogos de 6 dezenas que GARANTEM um premio minimo SE uma quantidade de
// sorteadas cair dentro do grupo (ex.: "quina se 5 cairem no grupo").
// O orcamento e dividido em 3 grupos diferentes (mesmos criterios, selecoes diferentes).
//
// Honestidade: nenhuma tecnica muda a chance de cada dezena (todas sao iguais). O fechamento
// so organiza os jogos para cobrir um cenario; o ganho real e evitar padroes populares
// (datas 01-31, sequencias, jogos ja sorteados) para nao dividir o premio.
import { comb, rng, pares, soma } from "./gerador.js";
import { popularidade } from "./espalhado.js";

export const CONFIG = {
  mega: { total: 60, grupo: 35, preco: 6.0, garantias: { "5-5": "Quina se 5 cairem no grupo", "4-4": "Quadra se 4 cairem no grupo", "4-5": "Quadra se 5 cairem no grupo" } },
  dupla: { total: 50, grupo: 30, preco: 3.0, garantias: { "5-5": "Quina se 5 cairem no grupo", "4-4": "Quadra se 4 cairem no grupo", "3-3": "Terno se 3 cairem no grupo", "4-5": "Quadra se 5 cairem no grupo" } },
};
const K = 6; // dezenas por jogo no fechamento

// ---------- utilidades ----------
const BIN = []; for (let n = 0; n <= 64; n++) { BIN[n] = []; for (let k = 0; k <= 8; k++) BIN[n][k] = k > n ? 0 : comb(n, k); }
// posicao de um subconjunto (indices crescentes) na ordem "colex": rapido e sem colisao
const rank = (idx) => { let r = 0; for (let i = 0; i < idx.length; i++) r += BIN[idx[i]][i + 1]; return r; };
function* subconj(arr, k, ini = 0, cur = []) {
  if (cur.length === k) { yield cur; return; }
  for (let i = ini; i <= arr.length - (k - cur.length); i++) { cur.push(arr[i]); yield* subconj(arr, k, i + 1, cur); cur.pop(); }
}
const pc = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0xF0F0F0F) * 0x1010101) >>> 24; };
const mascara = (c) => { let lo = 0, hi = 0; for (const n of c) { if (n <= 30) lo |= 1 << (n - 1); else hi |= 1 << (n - 31); } return [lo, hi]; };
const embaralha = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// Limite inferior de Schonheim: minimo teorico de jogos para garantir t acertos se t cairem (m=t).
export function schonheim(v, k, t) {
  let b = 1;
  for (let i = t - 1; i >= 0; i--) b = Math.ceil(((v - i) / (k - i)) * b);
  return b;
}
// Limite inferior para qualquer garantia t-m: cenarios / maximo que um jogo cobre (e Schonheim se m=t).
export function minimoJogos(v, t, m) {
  const porJogo = m === t ? BIN[K][m] : BIN[K][m] + BIN[K][t] * (v - K);
  const base = Math.ceil(BIN[v][m] / porJogo);
  return m === t ? Math.max(base, schonheim(v, K, t)) : base;
}
// Probabilidade (hipergeometrica) de pelo menos m das 6 sorteadas cairem num grupo de v dezenas.
export function chanceNoGrupo(total, v, m) {
  let p = 0;
  for (let j = m; j <= 6; j++) p += comb(v, j) * comb(total - v, 6 - j);
  return p / comb(total, 6);
}

// ---------- 1) Nota estatistica de cada dezena ----------
// Frequencia nos ultimos 100 sorteios + atraso, padronizados (z). Peso suave: nao e previsao,
// e so um criterio objetivo e reproduzivel para "favoritas" em vez de palpite.
export function notasDezenas(historico, total, janela = 100) {
  const f = new Array(total + 1).fill(0), atraso = new Array(total + 1).fill(historico.length);
  historico.slice(0, janela).forEach((s) => s.forEach((n) => f[n]++));
  for (let n = 1; n <= total; n++) { const i = historico.findIndex((s) => s.includes(n)); if (i >= 0) atraso[n] = i; }
  const z = (arr) => { const v = arr.slice(1), m = v.reduce((a, b) => a + b, 0) / v.length; const dp = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1; return arr.map((x) => (x - m) / dp); };
  const zf = z(f), za = z(atraso);
  return Array.from({ length: total + 1 }, (_, n) => (n ? 0.5 * zf[n] + 0.5 * za[n] : 0));
}

// ---------- 2) Monta um grupo de favoritas equilibrado e "anti-divisao" ----------
// Regras: proporcao de dezenas acima de 31 pelo menos a do volante (foge das datas), quadrantes
// e pares/impares proporcionais (+-2).
export function montarGrupo(total, v, notas, evitar = []) {
  const altos = total - 31, minAltos = Math.ceil(v * altos / total);
  const quad = [0, 1, 2, 3].map((q) => rng(Math.floor(q * total / 4) + 1, Math.floor((q + 1) * total / 4) + 1));
  const ref = new Set(evitar.flat());
  for (let tent = 0; tent < 3000; tent++) {
    // sorteio ponderado sem reposicao (Efraimidis-Spirakis) com peso suave pela nota
    const ch = rng(1, total + 1).map((n) => ({ n, k: Math.random() ** (1 / Math.exp(0.35 * notas[n] - (ref.has(n) ? 0.15 : 0))) }));
    ch.sort((a, b) => b.k - a.k);
    const g = ch.slice(0, v).map((x) => x.n).sort((a, b) => a - b);
    if (g.filter((n) => n > 31).length < minAltos) continue;
    if (quad.some((q) => Math.abs(g.filter((n) => q.includes(n)).length - v / 4) > 2)) continue;
    if (Math.abs(pares(g) - v / 2) > 2) continue;
    return g;
  }
  // nao deveria acontecer: devolve as melhores notas
  return rng(1, total + 1).sort((a, b) => notas[b] - notas[a]).slice(0, v).sort((a, b) => a - b);
}

// Grupo menor (opcao B) tirado de um grupo cheio: melhores notas, MAS respeitando a regra
// anti-datas (proporcao minima acima de 31) e evitando dezenas ja usadas nos outros grupos menores.
export function subgrupo(g, v, notas, total, usadas) {
  const minAltos = Math.ceil(v * (total - 31) / total);
  const nota = (n) => notas[n] - 0.6 * (usadas[n] || 0);
  const ord = [...g].sort((a, b) => nota(b) - nota(a));
  const altos = ord.filter((n) => n > 31).slice(0, minAltos);
  const resto = ord.filter((n) => !altos.includes(n)).slice(0, v - altos.length);
  return [...altos, ...resto].sort((a, b) => a - b);
}

// ---------- 3) Fechamento guloso sobre o grupo ----------
// garantia "t-m": garante t acertos se m das sorteadas cairem no grupo (m = t ou t+1).
// Posicoes (0..5) de cada subconjunto de tamanho k de um jogo de 6 — calculadas uma vez.
const POS = {}; for (let k = 1; k <= K; k++) POS[k] = Array.from(subconj([0, 1, 2, 3, 4, 5], k), (x) => x.slice());
const marca = new Uint8Array(64);
// Posicoes dos k-subconjuntos de um bloco de n dezenas (n = 6 no fechamento comum, 8 no misto 8)
const POS_N = { 6: POS };
const posDe = (n, k) => ((POS_N[n] ||= {})[k] ||= Array.from(subconj([...Array(n).keys()], k), (x) => x.slice()));
function alvosCobertos(bloco, v, t, m, fn) {
  // bloco: indices 0..v-1 em ordem crescente. Chama fn(rank) para cada m-subconjunto do grupo
  // que tem >= t dezenas dentro do bloco (rank = posicao na ordem colex, sem montar arrays).
  for (const pos of posDe(bloco.length, m)) { let r = 0; for (let i = 0; i < m; i++) r += BIN[bloco[pos[i]]][i + 1]; fn(r); }
  if (m === t) return;
  // m = t + 1: t dezenas do bloco + 1 dezena de fora do bloco
  for (const b of bloco) marca[b] = 1;
  for (const pos of posDe(bloco.length, t)) {
    for (let x = 0; x < v; x++) {
      if (marca[x]) continue;
      let r = 0, idx = 1, foi = false;
      for (let i = 0; i < t; i++) { const a = bloco[pos[i]]; if (!foi && x < a) { r += BIN[x][idx++]; foi = true; } r += BIN[a][idx++]; }
      if (!foi) r += BIN[x][idx];
      fn(r);
    }
  }
  for (const b of bloco) marca[b] = 0;
}

export function fechamentoGrupo(grupo, garantia, maxJogos, extras = {}) {
  const [t, m] = garantia.split("-").map(Number), v = grupo.length;
  const totalAlvos = BIN[v][m], cob = new Uint8Array(totalAlvos);
  let cobertos = 0;
  const jaSorteados = extras.jaSorteados || new Set(), filtro = extras.filtro || (() => true), totalVolante = extras.total || 60;
  const k = extras.dezenas || K;   // dezenas por jogo (6; o misto 8 usa 8)
  // Array.from copia cada subconjunto na hora (o gerador reaproveita o mesmo array)
  const todosBlocos = BIN[v][k] <= 1000 ? Array.from(subconj([...Array(v).keys()], k), (b) => b.slice()) : null;
  const custo = m === t ? 1 : 25;   // "t se t+1 cairem" enumera ~25x mais cenarios por jogo
  const amostra = Math.max(40, Math.min(400, Math.floor(40000 / custo / Math.max(1, maxJogos))));
  const jogos = [], usados = new Set();
  const ganho = (b) => { let g = 0; alvosCobertos(b, v, t, m, (r) => { if (!cob[r]) g++; }); return g; };
  while (jogos.length < maxJogos && cobertos < totalAlvos) {
    const cands = todosBlocos || Array.from({ length: amostra }, () => embaralha([...Array(v).keys()]).slice(0, k).sort((a, b) => a - b));
    // estrito: so aceita jogos que passam no filtro (ex.: "no padrao"); se nenhum passar, libera
    const escolher = (soFiltro) => {
      let melhor = null, nota = -Infinity;
      for (const b of cands) {
        const dez = b.map((i) => grupo[i]), tk = dez.join(",");
        if (usados.has(tk) || jaSorteados.has(tk)) continue;     // nunca repete jogo nem combinacao ja sorteada
        const passa = filtro(dez);
        if (soFiltro && !passa) continue;
        const g = ganho(b); if (g === 0) continue;
        // desempate: passa nos filtros da loteria e e pouco popular (menos divisao de premio)
        const n = g - (passa ? 0 : 0.5) - 0.05 * popularidade(dez, totalVolante);
        if (n > nota) { nota = n; melhor = b; }
      }
      return melhor;
    };
    const melhor = (extras.estrito && escolher(true)) || escolher(false);
    if (!melhor) break;
    alvosCobertos(melhor, v, t, m, (r) => { if (!cob[r]) { cob[r] = 1; cobertos++; } });
    const dez = melhor.map((i) => grupo[i]); jogos.push(dez); usados.add(dez.join(","));
  }
  return { jogos, cobertura: cobertos / totalAlvos, completo: cobertos === totalAlvos };
}

// ---------- 4) Chance real do conjunto (simulacao) ----------
export function simularChances(lot, jogos, sorteios = 20000) {
  const total = CONFIG[lot].total, ms = jogos.map(mascara), nSort = lot === "dupla" ? 2 : 1;
  const faixas = lot === "dupla" ? [3, 4, 5] : [4, 5];
  const cont = Object.fromEntries(faixas.map((f) => [f, 0]));
  const uni = rng(1, total + 1);
  for (let s = 0; s < sorteios; s++) {
    let melhor = 0;
    for (let d = 0; d < nSort; d++) {
      // sorteia so 6 (Fisher-Yates parcial), sem embaralhar o volante inteiro
      let lo = 0, hi = 0;
      for (let i = 0; i < 6; i++) { const j = i + Math.floor(Math.random() * (total - i)); const x = uni[j]; uni[j] = uni[i]; uni[i] = x; if (x <= 30) lo |= 1 << (x - 1); else hi |= 1 << (x - 31); }
      for (const [a, b] of ms) { const h = pc(a & lo) + pc(b & hi); if (h > melhor) melhor = h; if (melhor === 6) break; }
    }
    for (const f of faixas) if (melhor >= f) cont[f]++;
  }
  const unicos = new Set(jogos.map((j) => j.join(","))).size, cs = comb(total, 6);
  const sena = lot === "dupla" ? 1 - (1 - unicos / cs) ** 2 : unicos / cs;
  // Comparacao honesta: a mesma quantidade de jogos COMUNS (independentes) teria esta chance.
  const comuns = {};
  for (const f of [...faixas, 6]) {
    let p = 0; for (let j = f; j <= 6; j++) p += comb(6, j) * comb(total - 6, 6 - j);
    p /= cs; const umSorteio = 1 - (1 - p) ** unicos;
    comuns[f] = nSort === 2 ? 1 - (1 - umSorteio) ** 2 : umSorteio;
  }
  return { ...Object.fromEntries(faixas.map((f) => [f, cont[f] / sorteios])), 6: sena, sorteios, comuns };
}

// ---------- 5) Orcamento completo: 3 grupos x 2 opcoes ----------
export function fechamentoOrcamento(lot, { historico, qtd, garantia, filtro, jaSorteados }) {
  const C = CONFIG[lot];
  if (!C.garantias[garantia]) throw Object.assign(new Error("Garantia invalida."), { status: 400 });
  const [t, m] = garantia.split("-").map(Number);
  const nGrupos = Math.min(3, qtd), partes = Array.from({ length: nGrupos }, (_, i) => Math.floor(qtd / nGrupos) + (i < qtd % nGrupos ? 1 : 0));
  const notas = notasDezenas(historico, C.total);
  const grupos = [];
  for (let i = 0; i < nGrupos; i++) grupos.push(montarGrupo(C.total, C.grupo, notas, grupos));
  const extras = { filtro, jaSorteados, total: C.total };

  // Opcao A: mantem o grupo cheio e usa o orcamento para cobrir o maximo
  const A = grupos.map((g, i) => ({ dezenas: g, ...fechamentoGrupo(g, garantia, partes[i], extras) }));
  // Opcao B: maior grupo (com as melhores dezenas de cada grupo) que fecha a garantia completa
  // O guloso precisa, na pratica, de pelo menos ~30% a mais que o minimo teorico: pula esses tamanhos.
  // O tamanho achado no 1o grupo e o ponto de partida dos outros (mesmo orcamento por grupo).
  let inicio = C.grupo;
  const usadas = {};
  const B = grupos.map((g, i) => {
    for (let v = inicio; v >= K; v--) {
      // grupos pequenos (<= 12) sao baratos: testa sempre que a teoria permitir
      const folga = v <= 12 ? 1 : m === t ? 1.15 : 1.5;
      if (minimoJogos(v, t, m) * folga > partes[i] && v > K) continue;
      const sub = subgrupo(g, v, notas, C.total, usadas);
      const r = fechamentoGrupo(sub, garantia, partes[i], extras);
      if (r.completo) { if (i === 0) inicio = v; for (const n of sub) usadas[n] = (usadas[n] || 0) + 1; return { dezenas: sub, ...r }; }
    }
    return { dezenas: [], jogos: [], cobertura: 0, completo: false };
  });
  const resumo = (op) => {
    const jogos = op.flatMap((g) => g.jogos);
    const v = op[0].dezenas.length;
    return {
      grupos: op.map((g) => ({ dezenas: g.dezenas, jogos: g.jogos, cobertura: g.cobertura, completo: g.completo, tamanho: g.dezenas.length, chanceCenario: g.dezenas.length ? chanceNoGrupo(C.total, g.dezenas.length, m) : 0 })),
      jogos, custo: jogos.length * C.preco, coberturaMedia: op.reduce((s, g) => s + g.cobertura, 0) / op.length,
      tamanhoGrupo: v, chances: jogos.length ? simularChances(lot, jogos) : null,
    };
  };
  return {
    garantia, descricao: C.garantias[garantia], preco: C.preco, qtdPedida: qtd,
    minimoTeorico: minimoJogos(C.grupo, t, m), grupoCheio: C.grupo,
    opcaoA: resumo(A), opcaoB: B.every((g) => g.jogos.length) ? resumo(B) : null,
  };
}
