// Testes do servidor sem Firebase de verdade: node teste.js
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { criarHandler, prepararDados, executar, LIM_GRATIS, FECH_OK, PRECO_DUPLA, PRECO_MEGA } from "./app.js";
import { comb } from "./gerador.js";
import { conferir, acertos } from "./conferir.js";
import { dividirLF14, fechamento14 } from "./lf14.js";

const DATA = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data");
const ler = (n) => JSON.parse(fs.readFileSync(path.join(DATA, n + ".json"), "utf8"));
const dados = prepararDados(ler("lotofacil"), ler("megasena"), ler("duplasena"));
let ok = 0;
const t = async (nome, f) => { await f(); ok++; console.log("ok ", nome); };

// ---------- servidor HTTP com dependencias falsas ----------
const usados = {};
const perfis = { gratis: { premium: false, admin: false }, prem: { premium: true, admin: false }, adm: { premium: false, admin: true } };
const handler = criarHandler({
  origens: ["https://site.teste"],
  verificarToken: async (tk) => { if (!perfis[tk]) throw new Error("token"); return tk; },
  perfil: async (uid) => perfis[uid],
  consumir: async (uid) => { usados[uid] = (usados[uid] || 0) + 1; if (usados[uid] > LIM_GRATIS) { const e = new Error("Limite diario atingido! Faca upgrade Premium."); e.status = 429; throw e; } return LIM_GRATIS - usados[uid]; },
  dados: async () => dados,
  // Caixa falsa: conta as consultas para testar a memoria
  buscarCaixa: async (jogo, n) => { caixaChamadas.push(jogo + "/" + (n || "ultimo")); if (n === "99999") { const e = new Error("Caixa respondeu 404"); e.status = 502; throw e; }
    return { numero: Number(n || 3867), dataApuracao: "30/12/2026", listaDezenas: ["01", "02", "03", "04", "05", "06"], listaDezenasSegundoSorteio: jogo === "duplasena" ? ["07", "08", "09", "10", "11", "12"] : null, extra: "nao deve vazar",
      listaRateioPremio: n === "3049" ? [] : [{ descricaoFaixa: "4 acertos", faixa: 3, numeroDeGanhadores: 10, valorPremio: 103.41, lixo: 1 }] }; },
});
const caixaChamadas = [];
const srv = http.createServer(handler); srv.keepAliveTimeout = 120000; await new Promise((r) => srv.listen(0, r)); // keepAlive longo: calculos pesados seguram o processo
const base = `http://127.0.0.1:${srv.address().port}`;
const gerar = async (tk, corpo) => { const r = await fetch(base + "/gerar", { method: "POST", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json", Origin: "https://site.teste" }, body: JSON.stringify(corpo) }); return { st: r.status, j: await r.json(), cors: r.headers.get("access-control-allow-origin") }; };

await t("saude", async () => { const r = await fetch(base + "/saude"); assert.equal(r.status, 200); });
await t("sem login -> 401", async () => { const r = await fetch(base + "/gerar", { method: "POST", body: "{}" }); assert.equal(r.status, 401); });
await t("token invalido -> 401", async () => { assert.equal((await gerar("xx", { acao: "lf10" })).st, 401); });
await t("CORS so para o site autorizado", async () => { assert.equal((await gerar("gratis", { acao: "lf10" })).cors, "https://site.teste"); usados.gratis = 0; });
await t("gratis: 3 geracoes e depois 429", async () => {
  for (let i = 0; i < 3; i++) { const r = await gerar("gratis", { acao: "lf10" }); assert.equal(r.st, 200); assert.equal(r.j.combos.length, 10); assert.equal(r.j.restantes, 2 - i); assert.equal(r.j.concurso, dados.lf.ultimo + 1); }
  const r = await gerar("gratis", { acao: "lf10" }); assert.equal(r.st, 429); assert.match(r.j.erro, /Limite/);
});
await t("gratis: funcoes Premium -> 403", async () => {
  for (const acao of ["lfTodos", "lfPads", "lf16", "lfFech", "lfOrc"]) assert.equal((await gerar("gratis", { acao, op: "17-14", qtd: 2, nums: 15, mp: 13 })).st, 403, acao);
});
await t("premium nao gasta geracao", async () => { for (let i = 0; i < 5; i++) assert.equal((await gerar("prem", { acao: "lf10" })).st, 200); assert.equal(usados.prem, undefined); });
await t("admin tem acesso Premium", async () => { assert.equal((await gerar("adm", { acao: "lf16" })).st, 200); });
await t("16 numeros: 30 jogos de 16", async () => { const r = await gerar("prem", { acao: "lf16" }); assert.equal(r.j.combos.length, 30); assert.ok(r.j.combos.every((c) => c.length === 16)); });
await t("padroes / todos / pts", async () => {
  assert.ok((await gerar("prem", { acao: "lfTodos" })).j.combos.length > 5);
  assert.equal((await gerar("prem", { acao: "lfPads" })).j.combos.length, 30);
  const r = await gerar("prem", { acao: "lfPts", mp: 11 }); assert.ok(r.st === 200 || r.st === 404);
  assert.equal((await gerar("prem", { acao: "lfPts", mp: 99 })).st, 400);
});
await t("fechamento: opcoes validas e invalidas", async () => {
  assert.equal((await gerar("prem", { acao: "lfFech", op: "20-14" })).st, 400);
  assert.equal((await gerar("prem", { acao: "lfFech", op: "17-14", dez: [1, 2, 3] })).st, 400);
  const dez = Array.from({ length: 17 }, (_, i) => i + 1);
  const r = await gerar("prem", { acao: "lfFech", op: "17-14", dez }); assert.equal(r.st, 200);
  assert.ok(r.j.combos.every((c) => c.length === 15 && c.every((x) => dez.includes(x))));
  const a = await gerar("prem", { acao: "lfFech", op: "18-13" }); assert.equal(a.st, 200); assert.ok(a.j.titulo.includes("garante 13"));
});
await t("orcamento: limites", async () => {
  assert.equal((await gerar("prem", { acao: "lfOrc", nums: 16, qtd: 3 })).j.combos[0].length, 16);
  assert.equal((await gerar("prem", { acao: "lfOrc", nums: 15, qtd: 9999 })).st, 400);
  assert.equal((await gerar("prem", { acao: "lfOrc", nums: 17, qtd: 2 })).st, 400);
});
await t("mega e dupla (so login)", async () => {
  const m = await gerar("gratis", { acao: "megaOrc", qtd: 5 }); assert.equal(m.st, 200); assert.equal(m.j.lot, "mega"); assert.ok(m.j.combos.every((c) => c.length === 6 && c.every((x) => x >= 1 && x <= 60)));
  const d = await gerar("gratis", { acao: "duplaOrc", qtd: 4 }); assert.equal(d.j.combos.length, 4); assert.equal(d.j.concurso, dados.dupla.ultimo + 1);
  const e = await gerar("gratis", { acao: "dupla8" }); assert.equal(e.j.combos.length, 12); assert.ok(e.j.combos.every((c) => c.length === 8));
});
await t("dupla por orcamento: tabela de precos da Caixa", async () => {
  assert.deepEqual(PRECO_DUPLA, { 6: 3, 8: 84, 10: 630 });
  for (const n of [6, 8, 10]) assert.equal(PRECO_DUPLA[n], comb(n, 6) * 3, `C(${n},6) x R$ 3,00`);
});
await t("dupla por orcamento: 6, 8 e 10 dezenas", async () => {
  const valido = (c, n) => c.length === n && new Set(c).size === n && c.every((x, i) => Number.isInteger(x) && x >= 1 && x <= 50 && (i === 0 || x > c[i - 1]));
  const sem = await gerar("gratis", { acao: "duplaOrc", qtd: 3 });                 // app antigo (sem nums) = 6 dezenas
  assert.equal(sem.st, 200); assert.ok(sem.j.combos.every((c) => valido(c, 6)));
  for (const [n, q, total] of [[6, 11, "33,00"], [8, 3, "252,00"], [10, 2, "1260,00"], [8, 1, "84,00"], [10, 1, "630,00"]]) {
    const r = await gerar("gratis", { acao: "duplaOrc", nums: n, qtd: q });
    assert.equal(r.st, 200, `nums ${n}`); assert.equal(r.j.combos.length, q);
    assert.ok(r.j.combos.every((c) => valido(c, n)), `jogos de ${n}`);
    assert.equal(new Set(r.j.combos.map((c) => c.join(","))).size, q, "sem jogos repetidos");
    assert.equal(r.j.lot, "dupla"); assert.ok(r.j.titulo.includes(`${n} dezenas`) && r.j.titulo.includes(`total R$ ${total}`), r.j.titulo);
  }
  for (const n of [5, 7, 9, 11, "x", null]) assert.equal((await gerar("gratis", { acao: "duplaOrc", nums: n, qtd: 2 })).st, 400, `nums ${n}`);
  assert.equal((await gerar("gratis", { acao: "duplaOrc", nums: 8, qtd: 501 })).st, 400);
  assert.equal((await gerar("gratis", { acao: "duplaOrc", nums: 8, qtd: 0 })).st, 400);
});
await t("dupla por orcamento: 500 jogos de 8 e de 10 dezenas, todos diferentes", async () => {
  for (const n of [8, 10]) {
    const t0 = Date.now(); const r = await executar("duplaOrc", { nums: n, qtd: 500 }, dados, perfis.gratis, null);
    assert.equal(r.combos.length, 500); assert.equal(new Set(r.combos.map((c) => c.join(","))).size, 500, `repetidos em ${n}`);
    assert.ok(r.combos.every((c) => c.length === n)); console.log(`   ${n} dezenas x 500 jogos em ${Date.now() - t0} ms`);
  }
});
await t("mega por orcamento: tabela de precos da Caixa", async () => {
  assert.deepEqual(PRECO_MEGA, { 6: 6, 7: 42, 8: 168 });
  for (const n of [6, 7, 8]) assert.equal(PRECO_MEGA[n], comb(n, 6) * 6, `C(${n},6) x R$ 6,00`);
});
await t("mega por orcamento: 6, 7 e 8 dezenas", async () => {
  const valido = (c, n) => c.length === n && new Set(c).size === n && c.every((x, i) => Number.isInteger(x) && x >= 1 && x <= 60 && (i === 0 || x > c[i - 1]));
  const sem = await gerar("adm", { acao: "megaOrc", qtd: 3 });                 // app antigo (sem nums) = 6 dezenas
  assert.equal(sem.st, 200); assert.ok(sem.j.combos.every((c) => valido(c, 6)));
  for (const [n, q, total] of [[6, 5, "30,00"], [7, 3, "126,00"], [8, 2, "336,00"], [7, 1, "42,00"], [8, 1, "168,00"]]) {
    const r = await gerar("adm", { acao: "megaOrc", nums: n, qtd: q });
    assert.equal(r.st, 200, `nums ${n}`); assert.equal(r.j.combos.length, q);
    assert.ok(r.j.combos.every((c) => valido(c, n)), `jogos de ${n}`);
    assert.equal(new Set(r.j.combos.map((c) => c.join(","))).size, q, "sem jogos repetidos");
    assert.equal(r.j.lot, "mega"); assert.ok(r.j.titulo.includes(`${n} dezenas`) && r.j.titulo.includes(`total R$ ${total}`), r.j.titulo);
  }
  for (const n of [5, 9, 10, "x", null]) assert.equal((await gerar("adm", { acao: "megaOrc", nums: n, qtd: 2 })).st, 400, `nums ${n}`);
});
await t("mega por orcamento: 500 jogos de 7 e de 8 dezenas, todos diferentes", async () => {
  for (const n of [7, 8]) {
    const t0 = Date.now(); const r = await executar("megaOrc", { nums: n, qtd: 500 }, dados, perfis.gratis, null);
    assert.equal(r.combos.length, 500); assert.equal(new Set(r.combos.map((c) => c.join(","))).size, 500, `repetidos em ${n}`);
    assert.ok(r.combos.every((c) => c.length === n)); console.log(`   ${n} dezenas x 500 jogos em ${Date.now() - t0} ms`);
  }
});
await t("orcamento espalhado: 2a metade leva em conta a 1a (anteriores)", async () => {
  const { gerarEspalhado } = await import("./espalhado.js");
  const G = await import("./gerador.js");
  const todos = []; for (let i = 0; i < dados.dupla.d1.length; i++) { todos.push(dados.dupla.d1[i]); if (dados.dupla.d2[i]) todos.push(dados.dupla.d2[i]); }
  const cfg = { total: 50, tamanho: 6, minimo: 3, historico: todos, filtro: G.filtDupla, maxIguais: 5 };
  const p1 = gerarEspalhado(cfg, 14), p2 = gerarEspalhado(cfg, 14, p1);
  assert.equal(p1.length, 14); assert.equal(p2.length, 14);
  const k1 = new Set(p1.map((c) => c.join(",")));
  assert.ok(p2.every((c) => !k1.has(c.join(","))), "2a metade nao repete jogo da 1a");
  const uso = new Array(51).fill(0); [...p1, ...p2].forEach((c) => c.forEach((n) => uso[n]++));
  assert.ok(Math.max(...uso) <= 6, "nenhuma dezena em mais de 6 dos 28 jogos: " + Math.max(...uso));
  assert.ok([...p1, ...p2].every((c) => G.filtDupla(c)), "todas as regras da Dupla");
});
await t("orcamento espalhado: nenhuma dezena domina (9 jogos, todas as loterias)", async () => {
  for (const [acao, nums, tot] of [["duplaOrc", 6, 50], ["duplaOrc", 8, 50], ["duplaOrc", 10, 50], ["megaOrc", 6, 60], ["megaOrc", 7, 60], ["megaOrc", 8, 60]]) {
    const r = await executar(acao, { nums, qtd: 9 }, dados, perfis.prem, null);
    const uso = new Array(tot + 1).fill(0); r.combos.forEach((c) => c.forEach((n) => uso[n]++));
    assert.ok(Math.max(...uso) <= 4, `${acao} ${nums}: dezena em ${Math.max(...uso)} de 9 jogos`);
  }
  const lf = await executar("lfOrc", { nums: 15, qtd: 10 }, dados, perfis.prem, null);
  assert.equal(lf.combos.length, 10); assert.ok(lf.combos.every((c) => c.length === 15));
});
await t("fechamento por orcamento: 3 grupos, opcoes A e B, garantia conferida por forca bruta", async () => {
  function* cmb(a, k, s0 = 0, c = []) { if (c.length === k) { yield c.slice(); return; } for (let i = s0; i <= a.length - (k - c.length); i++) { c.push(a[i]); yield* cmb(a, k, i + 1, c); c.pop(); } }
  for (const [lot, gar, qtd, tam] of [["mega", "5-5", 30, 35], ["dupla", "3-3", 60, 30], ["dupla", "4-5", 45, 30]]) {
    const r = await executar("fechOrc", { lot, garantia: gar, qtd }, dados, perfis.prem, null);
    const [t, m] = gar.split("-").map(Number);
    assert.equal(r.opcaoA.grupos.length, 3); assert.equal(r.opcaoA.jogos.length, qtd);
    assert.ok(r.opcaoA.grupos.every((g) => g.tamanho === tam), "grupo cheio");
    const total = lot === "mega" ? 60 : 50, minAltos = Math.ceil(tam * (total - 31) / total);
    assert.ok(r.opcaoA.grupos.every((g) => g.dezenas.filter((n) => n > 31).length >= minAltos), "anti-datas: dezenas acima de 31");
    assert.ok(r.opcaoA.grupos.every((g) => g.jogos.every((j) => j.length === 6 && j.every((x) => g.dezenas.includes(x)))), "jogos dentro do grupo");
    assert.equal(new Set(r.opcaoA.jogos.map((j) => j.join(","))).size, qtd, "sem jogos repetidos");
    assert.ok(r.opcaoB, "opcao B existe"); assert.ok(r.opcaoB.jogos.length <= qtd, "B cabe no orcamento");
    assert.ok(r.opcaoB.grupos.every((g) => g.dezenas.filter((n) => n > 31).length >= Math.ceil(g.tamanho * (total - 31) / total)), "anti-datas tambem no grupo menor");
    for (const g of r.opcaoB.grupos) {
      assert.ok(g.completo);
      for (const T of cmb(g.dezenas, m)) assert.ok(g.jogos.some((j) => j.filter((x) => T.includes(x)).length >= t), `${lot} ${gar}: cenario ${T} sem garantia`);
    }
    assert.ok(r.opcaoA.chances && r.opcaoA.chances.comuns, "chance real + comparacao");
  }
  assert.equal((await gerar("gratis", { acao: "fechOrc", lot: "mega", garantia: "5-5", qtd: 10 })).st, 403, "Premium");
  assert.equal((await gerar("prem", { acao: "fechOrc", lot: "mega", garantia: "3-3", qtd: 10 })).st, 400, "Mega nao premia terno");
  assert.equal((await gerar("prem", { acao: "fechOrc", lot: "lf", garantia: "5-5", qtd: 10 })).st, 400);
});
await t("dupla misto: divisao 50/20/30, jogos de 6 e 8, fechamento no padrao", async () => {
  // checagens por HTTP primeiro: os calculos abaixo seguram o processo e a conexao parada expira
  assert.equal((await gerar("prem", { acao: "duplaMisto", valor: 100, base: 10 })).st, 400, "base so 6 ou 8");
  assert.equal((await gerar("gratis", { acao: "duplaMisto", valor: 100 })).st, 403, "Premium");
  assert.equal((await gerar("prem", { acao: "duplaMisto", valor: 2 })).st, 400, "abaixo de R$ 3");
  for (const [valor, n6, n8, nF] of [[100, 23, 0, 10], [420, 70, 1, 42], [1000, 177, 2, 100]]) {
    const r = await executar("duplaMisto", { valor }, dados, perfis.prem, null);
    const P = r.partes;
    assert.deepEqual([P.seis.jogos, P.oito.jogos, P.fechamento.jogos], [n6, n8, nF], `divisao de R$ ${valor}`);
    assert.ok(r.custo <= valor, "nao passa do orcamento");
    assert.equal(r.combos.length, n6 + n8 + nF);
    assert.ok(r.combos.slice(0, n6).every((c) => c.length === 6) && r.combos.slice(n6, n6 + n8).every((c) => c.length === 8) && r.combos.slice(n6 + n8).every((c) => c.length === 6), "ordem e tamanhos");
    assert.equal(new Set(r.combos.map((c) => c.join(","))).size, r.combos.length, "sem jogos repetidos");
    assert.equal(P.fechamento.noPadrao, nF, "fechamento 100% no padrao");
    assert.ok(r.combos.slice(n6 + n8).every((c) => c.every((x) => P.fechamento.grupo.includes(x))), "fechamento dentro do grupo de 30");
    assert.equal(r.padrao.caracteristicas.length, 9); assert.ok(r.padrao.backtest.noPadraoRecentes > 0);
  }
  // Misto 8: 30% em jogos de 10 (so arredonda para cima a partir de meio jogo); o resto meio a meio
  // em jogos de 8: espalhado e fechamento no padrao de 8 (o impar vai para o fechamento); sobra < R$ 84
  for (const [valor, n8, n10, nF] of [[1050, 2, 1, 3], [1500, 5, 1, 5], [3000, 14, 1, 14], [4725, 20, 2, 21], [10000, 40, 5, 41]]) {
    const r = await executar("duplaMisto", { valor, base: 8 }, dados, perfis.prem, null);
    const P = r.partes;
    assert.deepEqual([...P.lista.map((x) => [x.dezenas, x.jogos]), [P.fechamento.dezenas, P.fechamento.jogos]], [[8, n8], [10, n10], [8, nF]], `misto 8 de R$ ${valor}`);
    assert.ok(r.custo <= valor && valor - r.custo < 84, "sobra menor que 1 jogo de 8");
    const tams = r.combos.map((c) => c.length).join(",");
    assert.equal(tams, [...Array(n8).fill(8), ...Array(n10).fill(10), ...Array(nF).fill(8)].join(","), "ordem e tamanhos");
    assert.equal(new Set(r.combos.map((c) => c.join(","))).size, r.combos.length, "sem jogos repetidos");
    assert.equal(P.fechamento.noPadrao, nF, "fechamento de 8 no padrao");
    assert.ok(r.combos.slice(-nF).every((c) => c.every((x) => P.fechamento.grupo.includes(x))), "fechamento dentro do grupo de 30");
  }
  // (direto, sem HTTP: o laco acima segura o processo e a conexao parada do teste expira)
  await assert.rejects(executar("duplaMisto", { valor: 1000, base: 8 }, dados, perfis.prem, null),
    (e) => e.status === 400 && /nao e possivel.*R\$ 1\.050,00/.test(e.message), "sem jogo de 10 -> recusa");
});
await t("rota /caixa: lista fechada, memoria e campos minimos", async () => {
  const get = async (p) => { const r = await fetch(base + p); return { st: r.status, j: await r.json() }; };
  let r = await get("/caixa/lotofacil"); assert.equal(r.st, 200); assert.equal(r.j.numero, 3867); assert.equal(r.j.extra, undefined, "so campos necessarios");
  await get("/caixa/lotofacil"); assert.equal(caixaChamadas.filter((c) => c === "lotofacil/ultimo").length, 1, "2a consulta vem da memoria");
  r = await get("/caixa/duplasena/3050"); assert.equal(r.j.numero, 3050); assert.equal(r.j.listaDezenasSegundoSorteio.length, 6);
  assert.equal(r.j.listaRateioPremio[0].valorPremio, 103.41, "rateio repassado"); assert.equal(r.j.listaRateioPremio[0].lixo, undefined);
  await get("/caixa/duplasena/3050"); assert.equal(caixaChamadas.filter((c) => c === "duplasena/3050").length, 1, "concurso com rateio fica na memoria");
  await get("/caixa/duplasena/3049"); await get("/caixa/duplasena/3049"); assert.equal(caixaChamadas.filter((c) => c === "duplasena/3049").length, 2, "sem rateio ainda: nao guarda");
  assert.equal((await get("/caixa/quina")).st, 404, "loteria fora da lista");
  assert.equal((await get("/caixa/lotofacil/abc")).st, 404);
  assert.equal((await get("/caixa/../segredo")).st, 404);
  assert.equal((await get("/caixa/megasena/99999")).st, 502, "erro da Caixa vira 502");
});
await t("cabecalhos de seguranca (CSP) nas respostas", async () => {
  const r = await fetch(base + "/saude");
  assert.equal(r.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});
await t("acao desconhecida -> 400", async () => { assert.equal((await gerar("prem", { acao: "hack" })).st, 400); });
await t("todas as opcoes de fechamento rodam", async () => { for (const op of FECH_OK) { const r = await executar("lfFech", { op }, dados, perfis.prem, null); assert.ok(r.combos.length >= 1, op); } });

// ---------- conferencia com Firestore falso ----------
await t("acertos (lotofacil e dupla)", async () => {
  assert.deepEqual(acertos("lf", [1, 2, 3], [1, 2, 9]), { pontos: 2 });
  assert.deepEqual(acertos("dupla", [1, 2, 3, 4, 5, 6], [1, 2, 3, 40, 41, 42, 1, 2, 3, 4, 50, 51]), { pontos: 4, pontos1: 3, pontos2: 4 });
});
await t("conferir grava pontos so dos concursos ja sorteados", async () => {
  const store = new Map();
  const ref = (p) => ({ id: p.split("/").pop(), path: p, collection: (c) => col(p + "/" + c), set: async (d, o) => store.set(p, { ...(o?.merge ? store.get(p) : {}), ...d }) });
  const col = (p) => ({
    listDocuments: async () => [...new Set([...store.keys()].filter((k) => k.startsWith(p + "/")).map((k) => k.split("/").slice(0, 2).join("/")))].map(ref),
    where: (f, op, v) => ({ get: async () => ({ docs: [...store.entries()].filter(([k, d]) => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1 && d[f] === v).map(([k, d]) => ({ ref: ref(k), data: () => d })) }) }),
  });
  const db = { collection: col, doc: ref, batch: () => { const ops = []; return { update: (r, d) => ops.push(() => store.set(r.path, { ...store.get(r.path), ...d })), commit: async () => ops.forEach((f) => f()) }; } };
  const ul = dados.lf.ultimo, res = ler("lotofacil")[String(ul)].join(" ");
  store.set("combinacoes/u1/jogos/a", { lot: "lf", concurso: ul, numeros: res, pontos: null });          // 15 pontos
  store.set("combinacoes/u1/jogos/b", { lot: "lf", concurso: ul + 1, numeros: res, pontos: null });      // futuro
  store.set("combinacoes/u1/jogos/c", { numeros: res, pontos: null });                                   // antigo sem concurso
  store.set("combinacoes/u1/jogos/d", { lot: "dupla", concurso: dados.dupla.ultimo, numeros: "1 2 3 4 5 6", pontos: null });
  const r = await conferir(db, DATA);
  assert.equal(r.jogos, 2);
  assert.equal(store.get("combinacoes/u1/jogos/a").pontos, 15);
  assert.equal(store.get("combinacoes/u1/jogos/b").pontos, null);
  assert.equal(store.get("combinacoes/u1/jogos/c").pontos, null);
  assert.equal(typeof store.get("combinacoes/u1/jogos/d").pontos1, "number");
  const uc = store.get("usuarios/u1").ultimaConferencia; assert.ok(uc.concurso >= dados.dupla.ultimo); assert.ok(uc.qtd >= 1);
});
await t("Lotofacil 17/16/15: divisao 40/30/30 e fechamento 14 pts no grupo de 20", async () => {
  assert.deepEqual(dividirLF14(150000), { n17: 1, n16: 9, n15: 148, gasto: 1498, sobra: 2, limitado: false });
  assert.equal(dividirLF14(59500).n17, 1, "0,5 jogo arredonda para cima");
  assert.equal(dividirLF14(59400).n17, 0, "abaixo de meio jogo fica 0");
  assert.equal(dividirLF14(300000).n17, 3, "2,52 vira 3");
  const lim = dividirLF14(1000000); assert.ok(lim.limitado); assert.equal(lim.n17 + lim.n16 + lim.n15, 500);
  assert.equal((await gerar("gratis", { acao: "lfMisto", valor: 1500 })).st, 403, "Premium");
  const baixo = await gerar("prem", { acao: "lfMisto", valor: 594 }); assert.equal(baixo.st, 400); assert.match(baixo.j.erro, /595/);
  const r = (await gerar("prem", { acao: "lfMisto", valor: 1500 })).j;
  assert.deepEqual(r.partes.lista.map((x) => [x.dezenas, x.jogos]), [[17, 1], [16, 9], [15, 148]]);
  assert.equal(r.custo, 1498); assert.equal(r.combos.length, 158);
  assert.equal(r.partes.grupo.length, 20);
  assert.ok(r.combos.every((c) => new Set(c).size === c.length && c.every((n) => r.partes.grupo.includes(n))), "tudo dentro do grupo");
  assert.equal(new Set(r.combos.map(String)).size, r.combos.length, "sem jogos repetidos");
  // confere a cobertura por forca bruta: sorteios de 15 dentro do grupo com 14+ pontos
  const G = r.partes.grupo; let cob = 0, tot = 0;
  const rec = (ini, fora) => { if (fora.length === 5) { tot++; const s = new Set(G.filter((n) => !fora.includes(n)));
      if (r.combos.some((c) => c.filter((n) => s.has(n)).length >= 14)) cob++; return; }
    for (let i = ini; i < 20; i++) rec(i + 1, [...fora, G[i]]); };
  rec(0, []);
  assert.equal(tot, 15504); assert.ok(Math.abs(cob / tot - r.partes.cobertura) < 1e-9, "cobertura informada = conferida");
  assert.ok(r.partes.cobertura > 0.8, "R$ 1.500 cobre mais de 80%");
  const f = fechamento14(dados.lf.an.dl, dados.lf.an.ultimoSet, [{ dezenas: 17, n: 3 }, { dezenas: 16, n: 14 }, { dezenas: 15, n: 225 }]);
  assert.ok(f.cobertura > 0.98, "R$ 3.000 cobre quase tudo");
});
srv.close();
console.log(`\n${ok} testes passaram`);
