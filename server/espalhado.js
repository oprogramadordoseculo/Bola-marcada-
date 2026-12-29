// Gerador "espalhado" para a geracao POR ORCAMENTO (Lotofacil, Mega-Sena e Dupla Sena).
// Baseado no gerador_espalhado.py do usuario, somado aos filtros que o app ja usa em cada loteria.
//
// Nao aumenta a chance de premio por aposta nem o retorno medio. O que faz:
//  - cada jogo novo leva em conta TODOS os anteriores (inclusive a 1a metade do orcamento),
//    reduzindo dezenas repetidas e jogos parecidos -> mais chance de ao menos um premio menor;
//  - evita combinacoes populares (datas, sequencias) -> menos divisao de premio.
//
// Uso em duas metades (como no modulo original):
//   const parte1 = gerarEspalhado(cfg, 14);
//   const parte2 = gerarEspalhado(cfg, 14, parte1);   // "anteriores"
import { pesado, quentes, rng } from "./gerador.js";

// Pesos: aumente para dar mais importancia ao criterio (mesmos nomes do modulo Python)
export const PESO_REPETICAO = 10; // jogos parecidos entre si
export const PESO_USO = 3;        // dezenas usadas demais
export const PESO_POPULAR = 2;    // datas e sequencias
export const PESO_EXTRA = 1;      // criterio proprio da loteria (ex.: moldura/centro na Lotofacil)
// Peso das dezenas quentes/frias no sorteio dos candidatos (antes era 2,5 x 0,6 = 4 vezes).
const PESO_QUENTE = 1.5, PESO_NORMAL = 1.0, PESO_FRIA = 0.75;

// Jogo como 2 mascaras de 32 bits (dezenas 1-30 e 31-60): comparar jogos fica muito rapido.
const pc = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0xF0F0F0F) * 0x1010101) >>> 24; };
const mascara = (c) => { let lo = 0, hi = 0; for (const n of c) { if (n <= 30) lo |= 1 << (n - 1); else hi |= 1 << (n - 31); } return [lo, hi]; };

// Pontos por padroes que muita gente joga (0 = pouco popular). Igual ao modulo Python.
export function popularidade(jogo, total) {
  const j = [...jogo].sort((a, b) => a - b);
  let pontos = 0;
  const datas = j.filter((n) => n <= 31).length;            // excesso de numeros de data
  const esperado = j.length * Math.min(31, total) / total;
  pontos += Math.max(0, datas - esperado - 0.5);
  let trincas = 0;                                           // trincas de numeros seguidos
  for (let i = 0; i + 2 < j.length; i++) if (j[i + 2] - j[i] === 2) trincas++;
  pontos += Math.max(0, trincas - j.length * (j.length / total) ** 2);
  const passos = new Set(); for (let i = 1; i < j.length; i++) passos.add(j[i] - j[i - 1]);
  if (passos.size === 1) pontos += 3;                        // intervalo sempre igual (5 10 15 20...)
  return pontos;
}

/**
 * cfg = {
 *   total, tamanho, minimo,      // dezenas no volante, dezenas por jogo, acertos que premiam
 *   historico,                   // sorteios do mais recente p/ o mais antigo (Dupla: 1o e 2o juntos)
 *   filtro(c) -> bool,           // regras da loteria para o tamanho do jogo
 *   maxIguais,                   // rejeita jogo com maxIguais ou mais dezenas iguais a outro
 *   extra(c, q, fr) -> numero,   // (opcional) nota extra; menor = melhor
 * }
 * Devolve somente os jogos novos, cada um em ordem crescente.
 */
export function gerarEspalhado(cfg, quantidade, anteriores = []) {
  const { total, tamanho, minimo, historico, filtro, maxIguais, extra } = cfg;
  const { q, fr } = quentes(historico, total, 15);
  const uni = rng(1, total + 1);
  const pesos = uni.map((n) => (q.has(n) ? PESO_QUENTE : fr.has(n) ? PESO_FRIA : PESO_NORMAL));
  const prontos = anteriores.map((j) => mascara(j));
  const chaves = new Set(anteriores.map((j) => [...j].sort((a, b) => a - b).join(",")));
  const uso = new Array(total + 1).fill(0);
  for (const j of anteriores) for (const n of j) uso[n]++;
  // Menos candidatos quando o orcamento e grande (mantem o servidor rapido).
  const alvo = Math.max(24, Math.min(300, Math.floor(6000 / Math.max(1, quantidade + prontos.length))));
  const iguais = (m, p) => pc(m[0] & p[0]) + pc(m[1] & p[1]);
  const novos = [];

  const sortear = (grupo, pesosGrupo) => pesado(grupo, pesosGrupo, tamanho).sort((a, b) => a - b);
  for (let k = 0; k < quantidade; k++) {
    // Metade dos candidatos: sorteio normal (com quentes/frias); metade: das dezenas menos usadas.
    const ordem = [...uni].sort((a, b) => uso[a] - uso[b] || Math.random() - 0.5);
    const grupo = ordem.slice(0, Math.min(total, tamanho * 2));
    const pesosGrupo = grupo.map((n) => pesos[n - 1]);
    const bons = [], reserva = [];
    for (let t = 0; bons.length < alvo && t < alvo * 40; t++) {
      const c = t % 2 ? sortear(grupo, pesosGrupo) : sortear(uni, pesos);
      const tk = c.join(",");
      if (chaves.has(tk)) continue;
      if (filtro(c)) bons.push(c); else if (reserva.length < alvo) reserva.push(c);
    }
    let candidatos = bons.length ? bons : reserva;  // se nenhum passar nas regras, usa os melhores possiveis
    // Regra "evita combos muito semelhantes": fora quem tem maxIguais+ dezenas iguais a um jogo pronto
    let cm = candidatos.map((c) => ({ c, m: mascara(c) }));
    const diferentes = cm.filter(({ m }) => prontos.every((p) => iguais(m, p) < maxIguais));
    if (diferentes.length) cm = diferentes;

    let melhor = null, melhorNota = Infinity;
    for (const { c, m } of cm) {
      let repeticao = 0;
      for (const p of prontos) { const r = iguais(m, p) - (minimo - 1); if (r > 0) repeticao += r * r; }
      let somaUso = 0; for (const n of c) somaUso += uso[n];
      const nota = PESO_REPETICAO * repeticao + PESO_USO * (somaUso / tamanho)
        + PESO_POPULAR * popularidade(c, total) + (extra ? PESO_EXTRA * extra(c, q, fr) : 0);
      if (nota < melhorNota) { melhorNota = nota; melhor = c; }
    }
    if (!melhor) break;
    prontos.push(mascara(melhor)); chaves.add(melhor.join(","));
    for (const n of melhor) uso[n]++;
    novos.push(melhor);
  }
  return novos;
}

// Orcamento inteiro em duas metades: a 2a leva em conta a 1a (parametro "anteriores").
export function gerarEmDuasMetades(cfg, quantidade) {
  const m1 = Math.ceil(quantidade / 2);
  const parte1 = gerarEspalhado(cfg, m1);
  const parte2 = gerarEspalhado(cfg, quantidade - m1, parte1);
  return [...parte1, ...parte2];
}
