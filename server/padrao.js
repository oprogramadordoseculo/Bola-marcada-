// Analise de padroes dos sorteios de 6 dezenas (Dupla Sena) e filtro "no padrao".
//
// Para cada caracteristica (pares, soma, quadrantes...), acha a FAIXA TIPICA dos sorteios
// analisados e compara com jogos totalmente aleatorios. Tambem faz um teste de repeticao
// (backtest): o padrao tirado dos concursos mais antigos acertou os mais recentes?
// Resultado esperado pela matematica: os sorteios seguem a mesma distribuicao de jogos
// aleatorios — o "padrao" e a forma natural das combinacoes, nao uma previsao.
import { rng, pares, soma } from "./gerador.js";

const QD = [rng(1, 13), rng(13, 25), rng(25, 38), rng(38, 51)].map((a) => new Set(a));

// Caracteristicas de um jogo de 6. "anterior" = dezenas do concurso anterior (para repetidas).
export const CARACT = [
  { id: "pares", nome: "Dezenas pares", f: (c) => pares(c) },
  { id: "soma", nome: "Soma das dezenas", f: (c) => soma(c), passo: 20 },
  { id: "altas", nome: "Dezenas acima de 25", f: (c) => c.filter((n) => n > 25).length },
  { id: "datas", nome: "Dezenas acima de 31", f: (c) => c.filter((n) => n > 31).length },
  { id: "quadMax", nome: "Maximo num quadrante", f: (c) => Math.max(...QD.map((q) => c.filter((n) => q.has(n)).length)) },
  { id: "quadVazios", nome: "Quadrantes vazios", f: (c) => QD.filter((q) => !c.some((n) => q.has(n))).length },
  { id: "seguidas", nome: "Pares de dezenas seguidas", f: (c) => { let k = 0; for (let i = 1; i < c.length; i++) if (c[i] === c[i - 1] + 1) k++; return k; } },
  { id: "finais", nome: "Finais repetidos (mesmo ultimo digito)", f: (c) => 6 - new Set(c.map((n) => n % 10)).size },
  { id: "repetidas", nome: "Repetidas do concurso anterior", f: (c, ant) => (ant ? c.filter((n) => ant.has(n)).length : null) },
];

const balde = (car, v) => (car.passo ? Math.floor(v / car.passo) * car.passo : v);

// Faixa tipica: menor intervalo continuo de valores que junta pelo menos `alvo` dos sorteios.
function faixaTipica(valores, alvo) {
  const cont = new Map(); for (const v of valores) cont.set(v, (cont.get(v) || 0) + 1);
  const ks = [...cont.keys()].sort((a, b) => a - b), n = valores.length;
  let melhor = [ks[0], ks[ks.length - 1]], larg = Infinity;
  for (let i = 0; i < ks.length; i++) {
    let s = 0;
    for (let j = i; j < ks.length; j++) { s += cont.get(ks[j]); if (s / n >= alvo) { if (ks[j] - ks[i] < larg) { larg = ks[j] - ks[i]; melhor = [ks[i], ks[j]]; } break; } }
  }
  return melhor;
}

// sorteios: lista de {dezenas (ordenadas), anterior (Set|null)} do mais recente p/ o mais antigo.
function perfil(sorteios, alvo = 0.75) {
  return CARACT.map((car) => {
    const vals = sorteios.map((s) => car.f(s.dezenas, s.anterior)).filter((v) => v !== null).map((v) => balde(car, v));
    const [a, b] = faixaTipica(vals, alvo);
    return { id: car.id, nome: car.nome, de: a, ate: car.passo ? b + car.passo - 1 : b, pctSorteios: vals.filter((v) => v >= a && v <= b).length / vals.length };
  });
}
const dentro = (p, c, ant) => p.every((x) => { const car = CARACT.find((k) => k.id === x.id); const v = car.f(c, ant); return v === null || (v >= x.de && v <= x.ate); });

// Monta a lista de sorteios a partir de d1/d2 (mais recente primeiro).
export function sorteiosDupla(d1, d2, concursos) {
  const out = [];
  for (let i = 0; i < Math.min(concursos, d1.length - 1); i++) {
    const ant = new Set([...(d1[i + 1] || []), ...(d2[i + 1] || [])]);
    for (const s of [d1[i], d2[i]]) if (s && s.length === 6) out.push({ dezenas: [...s].sort((a, b) => a - b), anterior: ant });
  }
  return out;
}

export function analisarPadrao(d1, d2, { concursos = 300, recentes = 60, alvo = 0.75 } = {}) {
  const sorteios = sorteiosDupla(d1, d2, concursos);
  const p = perfil(sorteios, alvo);
  // Jogos aleatorios: quanto deles cai em cada faixa (mesma conta, sem "padrao" nenhum)
  const ult = new Set([...(d1[0] || []), ...(d2[0] || [])]);
  const N = 40000, aleat = [];
  for (let i = 0; i < N; i++) { const u = rng(1, 51); for (let k = 0; k < 6; k++) { const j = k + Math.floor(Math.random() * (50 - k)); [u[k], u[j]] = [u[j], u[k]]; } aleat.push(u.slice(0, 6).sort((a, b) => a - b)); }
  for (const x of p) { const car = CARACT.find((k) => k.id === x.id); x.pctAleatorio = aleat.filter((c) => { const v = car.f(c, ult); return v >= x.de && v <= x.ate; }).length / N; }
  const pctCombSorteios = sorteios.filter((s) => dentro(p, s.dezenas, s.anterior)).length / sorteios.length;
  const pctCombAleatorio = aleat.filter((c) => dentro(p, c, ult)).length / N;
  // Backtest: padrao dos concursos ANTIGOS (fora os `recentes`) aplicado aos recentes
  const novos = sorteios.slice(0, recentes * 2), velhos = sorteios.slice(recentes * 2);
  const pv = perfil(velhos, alvo);
  const acertouRecentes = novos.filter((s) => dentro(pv, s.dezenas, s.anterior)).length / novos.length;
  const previsto = velhos.filter((s) => dentro(pv, s.dezenas, s.anterior)).length / velhos.length;
  const aleatPv = aleat.filter((c) => dentro(pv, c, ult)).length / N;
  return {
    concursos: Math.min(concursos, d1.length - 1), sorteios: sorteios.length, caracteristicas: p,
    combinado: { pctSorteios: pctCombSorteios, pctAleatorio: pctCombAleatorio },
    backtest: { recentes, noPadraoRecentes: acertouRecentes, noPadraoAntigos: previsto, noPadraoAleatorios: aleatPv },
    filtro: (c) => dentro(p, c, ult),
  };
}
