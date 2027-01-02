// Lotofacil "misto 17/16/15" por orcamento com as regras do fechamento de 14 pontos.
//
// Divisao (decisao do usuario, 02/01/2027): 40% em jogos de 17 dezenas (a fracao so vira mais um
// jogo a partir de meio jogo: 0,4 fica 0; 0,84 vira 1) e o resto meio a meio entre jogos de 16 e
// de 15 (a sobra dos 16 vai para os 15). Sem nenhum jogo de 17 nao e possivel (minimo R$ 595).
//
// Fechamento: todos os jogos saem de um grupo de 20 favoritas (frequencia + atraso) e sao
// escolhidos, um a um, para cobrir o maximo de casos de "14 pontos se as 15 sorteadas cairem no
// grupo". Cada caso = as 5 dezenas do grupo que NAO saem (E). Um jogo J (de k dezenas) deixa de
// fora X = grupo - J (20-k dezenas) e faz |J ∩ sorteio| = 15 - |X| + |X ∩ E| pontos; logo faz 14+
// quando |X ∩ E| >= |X| - 1. Um jogo de 17 cobre 2.176 dos 15.504 casos, um de 16 cobre 496 e um
// de 15 cobre 76. Os filtros de sempre (pares, primos, repetidas do ultimo, soma) so desempatam: como no
// fechamento 17->14 do app, a garantia vem primeiro.
//
// Honestidade: nao muda a chance de cada dezena; a garantia so vale se as 15 cairem no grupo.
import { rng, pares, soma, pontLF, quentes, filtLF, filtLF16 } from "./gerador.js";
import { notasDezenas } from "./fechorc.js";

export const PRECO_LF = { 15: 3.5, 16: 56.0, 17: 476.0 };
export const GRUPO_LF14 = 20;
const PRI = new Set([2, 3, 5, 7, 11, 13, 17, 19, 23]);

// Jogo de 17: faixas proporcionais as de 15 e 16.
export function filtLF17(c, uS) {
  const p = pares(c); if (p < 7 || p > 9) return false;
  const pr = c.filter((n) => PRI.has(n)).length; if (pr < 5 || pr > 7) return false;
  const rep = c.filter((n) => uS.has(n)).length; if (rep < 9 || rep > 12) return false;
  const s = soma(c); if (s < 205 || s > 240) return false;
  return true;
}
const FILTRO = { 15: filtLF, 16: filtLF16, 17: filtLF17 };

// Divisao do orcamento em centavos (o app repete a conta para a previa: calcLF14).
export function dividirLF14(vc, max = 500) {
  const P = (d) => Math.round(PRECO_LF[d] * 100);
  const x = vc * 0.4 / P(17);
  const n17 = Math.min(Math.floor(x) + (x - Math.floor(x) >= 0.5 ? 1 : 0), Math.floor(vc / P(17)));
  const resto = vc - n17 * P(17);
  const n16 = Math.floor(resto / 2 / P(16));
  let n15 = Math.floor((resto - n16 * P(16)) / P(15));
  const limitado = n17 + n16 + n15 > max;
  if (limitado) n15 = Math.max(0, max - n17 - n16);
  const gasto = n17 * P(17) + n16 * P(16) + n15 * P(15);
  return { n17, n16, n15, gasto: gasto / 100, sobra: (vc - gasto) / 100, limitado };
}

export function grupoFavoritas(dl, v = GRUPO_LF14) {
  const notas = notasDezenas(dl, 25);
  return rng(1, 26).sort((a, b) => notas[b] - notas[a] || a - b).slice(0, v).sort((a, b) => a - b);
}

// ---------- utilidades de bits (posicoes 0..19 dentro do grupo) ----------
const V = GRUPO_LF14, CHEIO = (1 << V) - 1;
const bits = (m) => { const r = []; for (let i = 0; i < V; i++) if (m & (1 << i)) r.push(i); return r; };
const pc = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0xF0F0F0F) * 0x1010101) >>> 24; };
function subMasks(lista, t) { // todas as mascaras com t posicoes escolhidas de `lista`
  const out = [];
  const rec = (ini, m, f) => { if (!f) { out.push(m); return; } for (let i = ini; i <= lista.length - f; i++) rec(i + 1, m | (1 << lista[i]), f - 1); };
  rec(0, 0, t); return out;
}
const CASOS = subMasks(rng(0, V), 5); // 15.504 casos (5 de fora)

// Casos que o jogo (mascara jm) cobre com 14+ pontos.
function casosCobertos(jm) {
  const xm = CHEIO ^ jm, X = bits(xm), J = bits(jm), out = [];
  for (let t = Math.max(0, X.length - 1); t <= Math.min(5, X.length); t++) {
    const A = subMasks(X, t), B = subMasks(J, 5 - t);
    for (const a of A) for (const b of B) out.push(a | b);
  }
  return out;
}
const embaralha = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// partes: [{dezenas, n}] na ordem de escolha (17 primeiro: cobrem mais).
export function fechamento14(dl, uS, partes) {
  const G = grupoFavoritas(dl), { q, fr } = quentes(dl);
  const jaSorteados = new Set(dl.map((s) => [...s].sort((a, b) => a - b).join(",")));
  const coberto = new Uint8Array(1 << V); let faltam = CASOS.length;
  const usados = new Set();
  const num = (m) => bits(m).map((i) => G[i]);
  for (const parte of partes) {
    const k = parte.dezenas, nx = V - k, filtro = FILTRO[k];
    parte.jogos = [];
    for (let i = 0; i < parte.n; i++) {
      const pend = faltam ? CASOS.filter((m) => !coberto[m]) : [];
      const cands = new Map();
      const add = (xm) => { const jm = CHEIO ^ xm; if (usados.has(jm) || cands.has(jm)) return; const c = num(jm);
        if (k === 15 && jaSorteados.has(c.join(","))) return; cands.set(jm, c); };
      // metade mirando casos ainda descobertos, metade ao acaso dentro do grupo
      const alvo = k === 15 ? 200 : 150;
      for (let t = 0; t < alvo * 4 && cands.size < alvo; t++) {
        let xm;
        if (pend.length && t % 2 === 0) {
          const e = bits(pend[Math.floor(Math.random() * pend.length)]), fora = embaralha(rng(0, V).filter((p) => !e.includes(p)));
          xm = [...embaralha(e).slice(0, nx - 1), fora[0]].reduce((m, p) => m | (1 << p), 0);
        } else xm = embaralha(rng(0, V)).slice(0, nx).reduce((m, p) => m | (1 << p), 0);
        add(xm);
      }
      const lista = [...cands.entries()].map(([jm, c]) => ({ jm, c, ok: filtro(c, uS), pt: pontLF(c, q, fr) }));
      for (const x of lista) { x.cob = faltam ? casosCobertos(x.jm) : []; x.ganho = x.cob.reduce((s, m) => s + (coberto[m] ? 0 : 1), 0); }
      // tudo coberto: prefere jogos diferentes dos ja escolhidos do mesmo tamanho
      if (!faltam) for (const x of lista) x.ganho = -Math.max(0, ...parte.jogos.map((j) => pc(j.jm & x.jm)));
      // a garantia vem primeiro; entre jogos que cobrem o mesmo tanto, ganha o que passa nos filtros
      lista.sort((a, b) => b.ganho - a.ganho || b.ok - a.ok || a.pt - b.pt);
      const m = lista[0]; if (!m) break;
      for (const c of m.cob) if (!coberto[c]) { coberto[c] = 1; faltam--; }
      usados.add(m.jm); parte.jogos.push(m);
    }
    parte.jogos = parte.jogos.map((x) => x.c);
  }
  return { grupo: G, partes, cobertura: 1 - faltam / CASOS.length, casos: CASOS.length, descobertos: faltam };
}
