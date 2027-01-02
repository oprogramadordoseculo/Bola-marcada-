// Logica HTTP do servidor de geracao. As dependencias (Firebase, dados) sao injetadas
// para poder testar sem credenciais.
import fs from "node:fs";
import * as G from "./gerador.js";
import { gerarEmDuasMetades } from "./espalhado.js";
import { fechamentoOrcamento, CONFIG as CFG_FECH, notasDezenas, montarGrupo, fechamentoGrupo, simularChances } from "./fechorc.js";
import { gerarEspalhado } from "./espalhado.js";
import { analisarPadrao } from "./padrao.js";
import { dividirLF14, fechamento14, PRECO_LF, GRUPO_LF14 } from "./lf14.js";

// Fechamentos pre-calculados (posicoes 0..n-1), gerados e conferidos por gerar_fechamentos.js.
const FECHAMENTOS = JSON.parse(fs.readFileSync(new URL("./fechamentos.json", import.meta.url), "utf8"));

export const LIM_GRATIS = 3;
export const FECH_OK = ["17-14", "18-13", "18-14", "19-12", "19-13", "20-12", "20-13"];
const PLF = 3.5, MAX_JOGOS = 500;
// Dupla Sena: preco oficial da Caixa (Portal Loterias) por quantidade de dezenas do jogo.
// 6 = R$ 3,00 · 8 = R$ 84,00 (28 apostas simples) · 10 = R$ 630,00 (210 apostas simples).
export const PRECO_DUPLA = { 6: 3.0, 8: 84.0, 10: 630.0 };
// Divisao do modo misto da Dupla (em centavos). Devolve as partes espalhadas (na ordem em que
// aparecem no resultado), o fechamento (nF jogos de dezF dezenas) e a ordem de corte do limite.
// base 6: 50% espalhado de 6 (recebe a sobra), 20% espalhado de 8, 30% fechamento de 6.
// base 8: 30% em jogos de 10; a fracao so arredonda para cima a partir de meio jogo (3,4 -> 3;
//   3,5 -> 4). Sem nenhum jogo de 10 o misto 8 nao e possivel (n10 = 0: o servidor recusa e o app
//   avisa). O resto vira jogos de 8, meio a meio: espalhado de 8 e fechamento no padrao de 8 (o
//   impar vai para o fechamento); menos de R$ 84 fica de sobra. O app repete esta conta (calcMisto) para mostrar a previa.
const fmtReais = (x) => "R$ " + x.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
export function dividirMisto(vc, base = 6) {
  const P = (d) => Math.round(PRECO_DUPLA[d] * 100);
  if (base === 8) {
    const x = vc * 0.3 / P(10);
    const n10 = Math.min(Math.floor(x) + (x - Math.floor(x) >= 0.5 ? 1 : 0), Math.floor(vc / P(10)));
    // o resto vira jogos de 8: metade espalhado, metade fechamento (o jogo impar vai para o
    // fechamento); o que nao chega a R$ 84 fica de sobra
    const t8 = Math.floor((vc - n10 * P(10)) / P(8)), n8 = Math.floor(t8 / 2), nF = t8 - n8;
    const partes = [{ nome: "espalhado", dezenas: 8, n: n8 }, { nome: "30% em 10 dezenas", dezenas: 10, n: n10 }];
    return { partes, nF, dezF: 8, n10, corte: ["F", partes[0], partes[1]] };
  }
  const nF = Math.floor(vc * 0.3 / P(6)), n8 = Math.floor(vc * 0.2 / P(8));
  const n6 = Math.floor((vc - n8 * P(8) - nF * P(6)) / P(6));
  const partes = [{ nome: "50% espalhado", dezenas: 6, n: n6 }, { nome: "20% espalhado", dezenas: 8, n: n8 }];
  return { partes, nF, dezF: 6, corte: [partes[0], "F", partes[1]] };
}
// Corta ate `max` jogos no total, na ordem d.corte ("F" = fechamento).
export function limitarMisto(d, max) {
  const soma = () => d.nF + d.partes.reduce((t, x) => t + x.n, 0);
  for (const o of d.corte) while (soma() > max && (o === "F" ? d.nF : o.n) > 0) { if (o === "F") d.nF -= 1; else o.n -= 1; }
  return d;
}
// Mega-Sena: 6 = R$ 6,00 · 7 = R$ 42,00 (7 apostas simples) · 8 = R$ 168,00 (28 apostas simples).
export const PRECO_MEGA = { 6: 6.0, 7: 42.0, 8: 168.0 };

export function hojeSP(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

// Converte os JSON de data/ ({"concurso": ["dezenas"...]}) nas estruturas usadas pelos geradores.
export function prepararDados(lf, mega, dupla) {
  const ord = (o, q) => Object.entries(o).filter(([, v]) => Array.isArray(v) && v.length === q)
    .sort((a, b) => Number(b[0]) - Number(a[0]));
  const lfE = ord(lf, 15), megaE = ord(mega, 6), duplaE = ord(dupla, 12);
  const cs = lfE.map(([k, v]) => ({ numero: Number(k), dezenas: v }));
  const { d1, d2 } = G.sepDupla(duplaE.map(([, v]) => v.map(Number)));
  return {
    lf: { an: G.anLFH(cs), ultimo: Number(lfE[0][0]) },
    mega: { dl: megaE.map(([, v]) => v.map(Number)), ultimo: Number(megaE[0][0]) },
    dupla: { d1, d2, ultimo: Number(duplaE[0][0]) },
  };
}

// Regras de cada loteria para o gerador espalhado do orcamento (mesmas das outras opcoes,
// proporcionais ao tamanho do jogo).
function cfgDupla(todos, n) {
  const F = G.FILT_DUPLA_N[n];
  const filtroN = (c) => { const p = G.pares(c), s = G.soma(c);
    if (p < F.pmin || p > F.pmax || s < F.smin || s > F.smax) return false;
    return !QD_D.some((qd) => c.filter((x) => qd.has(x)).length > F.qmax); };
  return { total: 50, tamanho: n, minimo: 3, historico: todos,      // historico dos 2 sorteios juntos
    filtro: n === 6 ? G.filtDupla : filtroN, maxIguais: n === 6 ? 5 : F.ov };
}
function cfgMega(dl, n) {
  return { total: 60, tamanho: n, minimo: 4, historico: dl,
    filtro: n === 6 ? (c) => G.filtMega(c) : (c) => G.filtMegaN(c, G.FILT_MEGA_N[n]),
    maxIguais: n === 6 ? 5 : G.FILT_MEGA_N[n].ov };
}
function cfgLF(an, n) {
  return { total: 25, tamanho: n, minimo: 11, historico: an.dl,
    filtro: n === 16 ? (c) => G.filtLF16(c, an.ultimoSet) : (c) => G.filtLF(c, an.ultimoSet),
    maxIguais: n === 16 ? 15 : 14, extra: (c, q, fr) => G.pontLF(c, q, fr) };
}
const QD_D = [new Set(G.rng(1, 13)), new Set(G.rng(13, 25)), new Set(G.rng(25, 38)), new Set(G.rng(38, 51))];

// Um jogo de n dezenas equivale a todos os jogos de 6 dentro dele (para simular a chance).
function* combinar6(j, ini = 0, cur = []) {
  if (cur.length === 6) { yield cur.slice(); return; }
  for (let i = ini; i <= j.length - (6 - cur.length); i++) { cur.push(j[i]); yield* combinar6(j, i + 1, cur); cur.pop(); }
}

function erro(status, msg) { const e = new Error(msg); e.status = status; return e; }
const inteiro = (v, min, max) => { const n = Math.floor(Number(v)); if (!Number.isFinite(n) || n < min || n > max) throw erro(400, "Valor invalido."); return n; };

// Executa a acao pedida. perfil = {premium, admin}; consumir() gasta 1 geracao gratis.
export async function executar(acao, p, dados, perfil, consumir) {
  const prem = perfil.premium || perfil.admin;
  const precisaPrem = () => { if (!prem) throw erro(403, "Funcao Premium. Veja os planos na aba Conta."); };
  const { lf, mega, dupla } = dados;
  const an = lf.an;
  let combos, tipo, titulo, lot = "lf", concurso = lf.ultimo + 1, restantes = null;

  switch (acao) {
    case "lf10": {
      if (!prem) restantes = await consumir(); // lanca 429 se acabou
      combos = G.gerarLF(an, 10); tipo = "10 Combinacoes"; titulo = "10 Combinacoes";
      break;
    }
    case "lfTodos": {
      precisaPrem();
      combos = G.gerarPorPadroes(an, G.todPad(an), 1);
      tipo = "Todos os Padroes"; titulo = "Todos os Padroes (1 combo/padrao)";
      break;
    }
    case "lfPads": {
      precisaPrem();
      combos = G.gerarPorPadroes(an, G.padLF(an, 3), 10);
      tipo = "3 Padroes 30 Combos"; titulo = "3 Padroes — 30 Combinacoes";
      break;
    }
    case "lfPts": {
      precisaPrem();
      const mp = inteiro(p.mp, 11, 14);
      const pads = G.padPts(an, mp);
      if (!pads.length) throw erro(404, "Nenhum padrao para " + mp + " pts.");
      combos = G.gerarPorPadroes(an, pads, 10);
      tipo = "Padroes " + mp + " Pts"; titulo = "Padroes " + mp + " Pontos — 30 Combinacoes";
      break;
    }
    case "lf16": {
      precisaPrem();
      combos = G.gerar16(an, 30); tipo = "16 Numeros 30 Combos"; titulo = "16 Numeros — 30 Combinacoes";
      break;
    }
    case "lfFech": {
      precisaPrem();
      const op = String(p.op || "");
      if (!FECH_OK.includes(op)) throw erro(400, "Opcao de fechamento invalida.");
      const [n, t] = op.split("-").map(Number);
      let dez = Array.isArray(p.dez) && p.dez.length ? [...new Set(p.dez.map(Number))].filter((x) => x >= 1 && x <= 25) : null;
      if (dez && dez.length !== n) throw erro(400, `Escolha exatamente ${n} dezenas (de 1 a 25).`);
      if (!dez) {
        const f = {}; for (let i = 1; i <= 25; i++) f[i] = 0;
        an.dl.slice(0, 30).forEach((d) => d.forEach((x) => f[x]++));
        dez = Object.keys(f).map(Number).sort((a, b) => f[b] - f[a] || a - b).slice(0, n);
      }
      // Embaralha as dezenas antes de encaixar: cada pedido sai diferente, com a mesma garantia.
      for (let i = dez.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [dez[i], dez[j]] = [dez[j], dez[i]]; }
      combos = FECHAMENTOS[op].map((jg) => jg.map((i) => dez[i]).sort((a, b) => a - b));
      tipo = `Fechamento ${n}d/${t}pts`;
      titulo = `Fechamento ${n} dezenas — garante ${t} pts — ${combos.length} jogos (R$ ${(combos.length * PLF).toFixed(2).replace(".", ",")})`;
      break;
    }
    case "lfOrc": {
      precisaPrem();
      const nums = inteiro(p.nums, 15, 16), q = inteiro(p.qtd, 1, MAX_JOGOS);
      combos = gerarEmDuasMetades(cfgLF(an, nums), q);
      tipo = `Orcamento ${q} jogos`; titulo = `Por Orcamento — ${q} jogo(s) de ${nums} dezenas`;
      break;
    }
    case "lfMisto": {
      // Lotofacil 17/16/15 por orcamento (40% em jogos de 17, o resto meio a meio entre 16 e 15),
      // todos dentro de um grupo de 20 favoritas, escolhidos para cobrir "14 pontos se as 15
      // cairem no grupo". Premium.
      precisaPrem();
      const vc = Math.round(Number(p.valor) * 100);
      if (!Number.isFinite(vc) || vc < 350 || vc > 100000000) throw erro(400, "Valor invalido.");
      const d = dividirLF14(vc, MAX_JOGOS);
      if (!d.n17) throw erro(400, `Com ${fmtReais(vc / 100)} nao e possivel: os 40% nao chegam a meio jogo de 17 dezenas (R$ 476,00). Valor minimo: R$ 595,00.`);
      const f = fechamento14(an.dl, an.ultimoSet, [{ dezenas: 17, n: d.n17 }, { dezenas: 16, n: d.n16 }, { dezenas: 15, n: d.n15 }]);
      const lista = f.partes.map((x) => ({ dezenas: x.dezenas, jogos: x.jogos.length, custo: x.jogos.length * PRECO_LF[x.dezenas] }));
      const custo = lista.reduce((t, x) => t + x.custo, 0);
      const combos = f.partes.flatMap((x) => x.jogos);
      const desc = lista.filter((x) => x.jogos).map((x) => `${x.jogos} de ${x.dezenas}`).join(" + ");
      return {
        combos, lot, concurso, restantes,
        tipo: "LF 14 pts " + lista.filter((x) => x.jogos).map((x) => `${x.jogos}x${x.dezenas}`).join(" + "),
        titulo: `Orcamento 17/16/15 (fechamento 14 pts) — ${desc} — total R$ ${custo.toFixed(2).replace(".", ",")}`,
        partes: { lista, grupo: f.grupo, tamanhoGrupo: GRUPO_LF14, cobertura: f.cobertura, casos: f.casos, descobertos: f.descobertos },
        custo, sobra: Math.round(vc - custo * 100) / 100, limitado: d.limitado,
      };
    }
    case "megaOrc": {
      const q = inteiro(p.qtd, 1, MAX_JOGOS);
      // Dezenas por jogo: 6 (padrao, compativel com versoes antigas do app), 7 ou 8.
      const nums = p.nums === undefined ? 6 : Math.floor(Number(p.nums));
      if (!PRECO_MEGA[nums]) throw erro(400, "Escolha 6, 7 ou 8 dezenas.");
      combos = gerarEmDuasMetades(cfgMega(mega.dl, nums), q);
      const total = (Math.round(PRECO_MEGA[nums] * 100) * q / 100).toFixed(2).replace(".", ",");
      lot = "mega"; concurso = mega.ultimo + 1;
      tipo = nums === 6 ? `Mega ${q} jogos` : `Mega ${q} jogos de ${nums}d`;
      titulo = `Por Orcamento — ${q} jogo(s) de ${nums} dezenas — total R$ ${total}`;
      break;
    }
    case "duplaOrc": {
      const q = inteiro(p.qtd, 1, MAX_JOGOS);
      // Dezenas por jogo: 6 (padrao, compativel com versoes antigas do app), 8 ou 10.
      const nums = p.nums === undefined ? 6 : Math.floor(Number(p.nums));
      if (!PRECO_DUPLA[nums]) throw erro(400, "Escolha 6, 8 ou 10 dezenas.");
      // Cada aposta concorre nos dois sorteios: usa o historico dos dois juntos.
      const todos = []; for (let i = 0; i < dupla.d1.length; i++) { todos.push(dupla.d1[i]); if (dupla.d2[i]) todos.push(dupla.d2[i]); }
      combos = gerarEmDuasMetades(cfgDupla(todos, nums), q);
      const total = (Math.round(PRECO_DUPLA[nums] * 100) * q / 100).toFixed(2).replace(".", ",");
      lot = "dupla"; concurso = dupla.ultimo + 1;
      tipo = nums === 6 ? `Dupla ${q} jogos` : `Dupla ${q} jogos de ${nums}d`;
      titulo = `Por Orcamento — ${q} jogo(s) de ${nums} dezenas — total R$ ${total}`;
      break;
    }
    case "fechOrc": {
      // Fechamento por orcamento com 3 grupos de favoritas (Mega: 35, Dupla: 30). Premium, como o
      // fechamento da Lotofacil. Devolve as 2 opcoes (grupo cheio com cobertura / grupo menor com
      // garantia completa) para a pessoa escolher no app.
      precisaPrem();
      const l = String(p.lot || "");
      if (!CFG_FECH[l]) throw erro(400, "Loteria invalida.");
      const q = inteiro(p.qtd, 1, MAX_JOGOS), gar = String(p.garantia || "");
      const todosD = []; for (let i = 0; i < dupla.d1.length; i++) { todosD.push(dupla.d1[i]); if (dupla.d2[i]) todosD.push(dupla.d2[i]); }
      const historico = l === "mega" ? mega.dl : todosD;
      const jaSorteados = new Set(historico.map((s) => [...s].sort((a, b) => a - b).join(",")));
      const r = fechamentoOrcamento(l, { historico, qtd: q, garantia: gar, jaSorteados, filtro: l === "mega" ? (c) => G.filtMega(c) : G.filtDupla });
      return { ...r, lot: l, concurso: (l === "mega" ? mega.ultimo : dupla.ultimo) + 1, tipo: "Fechamento por orcamento", titulo: "Fechamento por orcamento", combos: [], restantes };
    }
    case "duplaMisto": {
      // Dupla Sena "misto": 50% espalhado de 6 dezenas, 20% espalhado de 8 dezenas e 30% num
      // fechamento (terno se 3 cairem num grupo de 30 favoritas) so com jogos "no padrao" dos
      // ultimos 300 concursos. Premium (tem fechamento). Recebe o valor e divide no servidor.
      precisaPrem();
      const vc = Math.round(Number(p.valor) * 100);
      if (!Number.isFinite(vc) || vc < 300 || vc > 100000000) throw erro(400, "Valor invalido.");
      // base = dezenas dos jogos da parte de 50%: 6 (padrao, versoes antigas do app) ou 8.
      const base = p.base === undefined ? 6 : Math.floor(Number(p.base));
      if (base !== 6 && base !== 8) throw erro(400, "Base invalida (6 ou 8 dezenas).");
      const div = limitarMisto(dividirMisto(vc, base), MAX_JOGOS);
      if (base === 8 && !div.n10) throw erro(400, `Com ${fmtReais(vc / 100)} nao e possivel fazer o Misto 8: os 30% nao chegam a meio jogo de 10 dezenas (R$ 630,00). Valor minimo: R$ 1.050,00.`);
      const todos = []; for (let i = 0; i < dupla.d1.length; i++) { todos.push(dupla.d1[i]); if (dupla.d2[i]) todos.push(dupla.d2[i]); }
      const pad = analisarPadrao(dupla.d1, dupla.d2);
      const jaSorteados = new Set(todos.map((s) => [...s].sort((a, b) => a - b).join(",")));
      const grupo = montarGrupo(50, 30, notasDezenas(todos, 50));
      // jogo de 8 "no padrao": pelo menos metade das suas 28 apostas de 6 estao no padrao
      const filtroF = div.dezF === 6 ? pad.filtro : (j) => { let ok = 0; for (const c of combinar6(j)) if (pad.filtro(c)) ok++; return ok >= 14; };
      const fech = div.nF ? fechamentoGrupo(grupo, "3-3", div.nF, { filtro: filtroF, estrito: true, jaSorteados, total: 50, dezenas: div.dezF }) : { jogos: [], cobertura: 0 };
      // gera do fechamento para tras, cada parte levando as anteriores em conta (nao repetir dezenas)
      let anteriores = [...fech.jogos];
      for (const x of [...div.partes].reverse()) {
        x.jogos = x.n ? gerarEspalhado(cfgDupla(todos, x.dezenas), x.n, anteriores) : [];
        anteriores = [...anteriores, ...x.jogos];
      }
      const lista = div.partes.map((x) => ({ nome: x.nome, dezenas: x.dezenas, jogos: x.jogos.length, custo: x.jogos.length * PRECO_DUPLA[x.dezenas] }));
      const custoF = fech.jogos.length * PRECO_DUPLA[div.dezF];
      const custo = lista.reduce((t, x) => t + x.custo, 0) + custoF;
      const padrao = { concursos: pad.concursos, sorteios: pad.sorteios, caracteristicas: pad.caracteristicas, combinado: pad.combinado, backtest: pad.backtest };
      const todosJogos = [...div.partes.flatMap((x) => x.jogos), ...fech.jogos];
      const desc = lista.filter((x) => x.jogos).map((x) => `${x.jogos} de ${x.dezenas}`).join(" + ");
      const p50 = lista[0], p20 = lista[1];
      return {
        combos: todosJogos, lot: "dupla", concurso: dupla.ultimo + 1, restantes,
        tipo: `Dupla misto${base === 8 ? " 8" : ""} ` + lista.map((x) => `${x.jogos}x${x.dezenas}`).join(" + ") + ` + ${fech.jogos.length}x${div.dezF} fech`,
        titulo: `Misto${base === 8 ? " 8" : ""} — ${desc ? desc + " + " : ""}${fech.jogos.length} de ${div.dezF} do fechamento — total R$ ${custo.toFixed(2).replace(".", ",")}`,
        partes: {
          lista,
          // seis/oito: formato antigo (versoes anteriores do app)
          seis: { jogos: p50.jogos, custo: p50.custo, dezenas: p50.dezenas },
          oito: { jogos: p20.jogos, custo: p20.custo, dezenas: p20.dezenas },
          fechamento: { jogos: fech.jogos.length, dezenas: div.dezF, custo: custoF, grupo, cobertura: fech.cobertura, noPadrao: fech.jogos.filter(filtroF).length },
        },
        custo, padrao, chances: simularChances("dupla", todosJogos.flatMap((j) => (j.length === 6 ? [j] : [...combinar6(j)]))),
      };
    }
    case "dupla8": {
      combos = G.gerar8Dupla(dupla.d1, dupla.d2).combos;
      lot = "dupla"; concurso = dupla.ultimo + 1; tipo = "Dupla Sena 8 Dezenas"; titulo = "12 Combinacoes de 8 Dezenas";
      break;
    }
    default: throw erro(400, "Acao desconhecida.");
  }
  return { combos, tipo, titulo, lot, concurso, restantes };
}

// Cria o handler HTTP. deps: {origens, verificarToken(token)->uid, perfil(uid), consumir(uid), dados()}
// ---------- Resultados oficiais da Caixa, repassados pelo servidor ----------
// A Caixa bloqueia o GitHub (servidores fora do Brasil), mas aceita o Cloud Run em Sao Paulo.
// O atualizador diario usa esta rota como fonte oficial. Lista fechada de loterias, so numeros,
// memoria (10 min p/ o ultimo concurso, 1 dia p/ concurso especifico) e limite de 200 consultas/hora.
const CAIXA = "https://servicebus2.caixa.gov.br/portaldeloterias/api/";
const JOGOS_CAIXA = new Set(["lotofacil", "megasena", "duplasena"]);
export async function buscarCaixaReal(jogo, n) {
  const r = await fetch(CAIXA + jogo + (n ? "/" + n : ""), { headers: { "User-Agent": "Mozilla/5.0 (atualizador-resultados)", Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) { const e = new Error("Caixa respondeu " + r.status); e.status = 502; throw e; }
  return r.json();
}
function criarRotaCaixa(buscar) {
  const memoria = new Map(); let consultas = [];
  return async (pathname) => {
    const m = pathname.match(/^\/caixa\/([a-z]+)(?:\/(\d{1,5}))?$/);
    if (!m || !JOGOS_CAIXA.has(m[1])) { const e = new Error("Loteria invalida."); e.status = 404; throw e; }
    const chave = m[1] + "/" + (m[2] || "ultimo"), agora = Date.now(), validade = m[2] ? 86400000 : 600000;
    const guardado = memoria.get(chave);
    if (guardado && agora - guardado.em < validade) return guardado.dados;
    consultas = consultas.filter((t) => agora - t < 3600000);
    if (consultas.length >= 200) { const e = new Error("Muitas consultas. Tente mais tarde."); e.status = 429; throw e; }
    consultas.push(agora);
    const d = await buscar(m[1], m[2]);
    // devolve so o necessario (mesmos nomes de campo da Caixa)
    const dados = { numero: d.numero, dataApuracao: d.dataApuracao, listaDezenas: d.listaDezenas, listaDezenasSegundoSorteio: d.listaDezenasSegundoSorteio || null,
      listaRateioPremio: (d.listaRateioPremio || []).map((r) => ({ descricaoFaixa: r.descricaoFaixa, faixa: r.faixa, numeroDeGanhadores: r.numeroDeGanhadores, valorPremio: r.valorPremio })),
      fonte: "Caixa (via servidor 15 Pontos)" };
    if (memoria.size > 500) memoria.clear();
    if (dados.listaRateioPremio.length || !m[2]) memoria.set(chave, { em: agora, dados }); // sem rateio ainda: nao guarda por 1 dia
    return dados;
  };
}

export function criarHandler(deps) {
  const ocupado = new Set(), janela = new Map();
  const rotaCaixa = criarRotaCaixa(deps.buscarCaixa || buscarCaixaReal);
  return async (req, res) => {
    const origem = req.headers.origin || "";
    const cors = deps.origens.includes(origem) ? {
      "Access-Control-Allow-Origin": origem, "Vary": "Origin",
      "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    } : {};
    // API so devolve JSON: CSP fecha tudo (nada executa nem e embutido em outro site)
    const seg = { "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };
    const enviar = (st, obj) => { res.writeHead(st, { "Content-Type": "application/json; charset=utf-8", ...seg, ...cors }); res.end(JSON.stringify(obj)); };
    if (req.method === "OPTIONS") { res.writeHead(204, { ...seg, ...cors }); return res.end(); }
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/saude") return enviar(200, { ok: true });
    if (req.method === "GET" && url.pathname.startsWith("/caixa/")) {
      try { return enviar(200, await rotaCaixa(url.pathname)); }
      catch (e) { if (!e.status) console.error(e); return enviar(e.status || 502, { erro: e.status ? e.message : "Caixa indisponivel." }); }
    }
    if (req.method !== "POST" || url.pathname !== "/gerar") return enviar(404, { erro: "Nao encontrado." });

    let uid = null;
    try {
      const tk = (req.headers.authorization || "").replace(/^Bearer /, "");
      if (!tk) throw erro(401, "Faca login novamente.");
      try { uid = await deps.verificarToken(tk); } catch { throw erro(401, "Sessao expirada. Faca login novamente."); }

      // Limites anti-abuso: 1 pedido por vez e 30 por minuto por usuario.
      if (ocupado.has(uid)) throw erro(429, "Aguarde a geracao anterior terminar.");
      const agora = Date.now(), lista = (janela.get(uid) || []).filter((t) => agora - t < 60000);
      if (lista.length >= 30) throw erro(429, "Muitos pedidos. Aguarde um minuto.");
      lista.push(agora); janela.set(uid, lista);
      ocupado.add(uid);

      let corpo = "";
      for await (const ch of req) { corpo += ch; if (corpo.length > 10000) throw erro(413, "Pedido grande demais."); }
      let p; try { p = JSON.parse(corpo || "{}"); } catch { throw erro(400, "JSON invalido."); }
      const [perfil, dados] = await Promise.all([deps.perfil(uid), deps.dados()]);
      const r = await executar(String(p.acao || ""), p, dados, perfil, () => deps.consumir(uid));
      enviar(200, r);
    } catch (e) {
      if (!e.status) console.error(e);
      enviar(e.status || 500, { erro: e.status ? e.message : "Erro no servidor. Tente de novo." });
    } finally { if (uid) ocupado.delete(uid); }
  };
}
