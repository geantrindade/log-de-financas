// Leitor de PDFs do Nubank (fatura do cartão, extrato da conta, nota de negociação da corretora).
// Roda no navegador: o PDF é lido localmente com pdf.js e nada sai da máquina.
// Saída: documentos normalizados, sem CPF, endereço, agência ou conta. Nomes de contraparte só ficam em memória.
(function (root) {
  'use strict';
  const MES = {JAN:1, FEV:2, MAR:3, ABR:4, MAI:5, JUN:6, JUL:7, AGO:8, SET:9, OUT:10, NOV:11, DEZ:12};
  const MESX = {JANEIRO:1, FEVEREIRO:2, 'MARÇO':3, MARCO:3, ABRIL:4, MAIO:5, JUNHO:6, JULHO:7, AGOSTO:8, SETEMBRO:9, OUTUBRO:10, NOVEMBRO:11, DEZEMBRO:12};
  const p2 = n => String(n).padStart(2, '0');
  const ym = (y, m) => `${y}-${p2(m)}`;
  const brl = s => { const m = String(s).replace(/\s/g, '').match(/^([+\-−]?)(?:R\$)?([+\-−]?)(\d{1,3}(?:\.\d{3})*,\d{2})$/);
    if (!m) return null; const v = parseFloat(m[3].replace(/\./g, '').replace(',', '.')); return (m[1] || m[2]) && (m[1] || m[2]) !== '+' ? -v : v; };
  const isBRL = s => brl(s) != null;
  const r2 = v => Math.round(v * 100) / 100;
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  // tira CPF/CNPJ, banco, agência e conta; deixa só o nome da contraparte
  const contraparte = txt => norm(String(txt).split(/ - /)[0]).replace(/[•]+/g, '').replace(/\d{2,}[\d./-]*/g, '').replace(/\s+/g, ' ').trim();

  // ---------- PDF -> linhas com células ----------
  async function pdfLines(pdfjs, data) {
    const doc = await pdfjs.getDocument({data, isEvalSupported: false}).promise; const out = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent(); const rows = [];
      for (const it of tc.items) { if (!it.str || !it.str.trim()) continue;
        const x = it.transform[4], y = it.transform[5];
        let r = rows.find(r => Math.abs(r.y - y) < 2.5); if (!r) rows.push(r = {y, items: []});
        r.items.push({x, w: it.width, s: it.str}); }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) { r.items.sort((a, b) => a.x - b.x); const cells = [];
        for (const it of r.items) { const last = cells.at(-1);
          if (last && it.x - last.end < 6) { last.s += (it.x - last.end > 1 ? ' ' : '') + it.s; last.end = it.x + it.w; }
          else cells.push({x: it.x, end: it.x + it.w, s: it.s}); }
        out.push({page: p, cells: cells.map(c => ({x: Math.round(c.x), s: c.s.trim()})).filter(c => c.s)}); }
    }
    await doc.destroy?.();
    return out.filter(l => l.cells.length);
  }
  const txt = l => l.cells.map(c => c.s).join(' ');

  function detectar(lines) {
    const head = lines.slice(0, 60).map(txt).join('\n');
    if (/Nu Investimentos|Data Pregão/.test(head) && lines.some(l => l.cells[0]?.s === 'BOVESPA' || /Resumo dos Negócios/.test(txt(l)))) return 'nota';
    if (/FATURA \d{2} [A-Z]{3} \d{4}/.test(lines.map(txt).join('\n')) && /fatura/i.test(head)) return 'fatura';
    if (/\d{2} DE [A-ZÇ]+ DE \d{4} a \d{2} DE [A-ZÇ]+ DE \d{4}/.test(head) && /Movimentações|Saldo inicial/.test(head)) return 'extrato';
    if (/Convert Order History/.test(head) && /binance/i.test(head)) return 'cripto';
    return null;
  }

  // ---------- Fatura do cartão ----------
  function lerFatura(lines) {
    const all = lines.map(txt); const f = {tipo: 'fatura', transacoes: []};
    const v = all.join('\n').match(/FATURA (\d{2}) ([A-Z]{3}) (\d{4})/); f.vencimento = `${v[3]}-${p2(MES[v[2]])}-${v[1]}`;
    const vy = +v[3], vm = MES[v[2]];
    const ini = Math.max(0, lines.findIndex(l => /RESUMO DA FATURA/.test(txt(l))));
    const val = (re) => { const l = lines.slice(ini).find(l => re.test(l.cells[0]?.s || '') && isBRL(l.cells.at(-1).s)); return l ? brl(l.cells.at(-1).s) : null; };
    f.total = val(/^Total a pagar$/); f.anterior = val(/^Fatura anterior$/); f.pagamento = val(/^Pagamento recebido$/);
    f.compras = val(/^Total de compras de todos os cartões/); f.iof = val(/^IOF de compras internacionais$/) || 0; f.outros = val(/^Outros lançamentos$/) || 0;
    let on = false, last = null;
    for (const l of lines) {
      const c = l.cells, s0 = c[0].s;
      if (s0 === 'TRANSAÇÕES') { on = true; continue; }
      if (!on) continue;
      const d = s0.match(/^(\d{2}) ([A-Z]{3})$/);
      if (d && c.length >= 3 && isBRL(c.at(-1).s)) {
        const desc = c.slice(1, -1).map(x => x.s).filter(s => !/^•+ \d{4}$/.test(s)).join(' ');
        if (/^Pagamento em /.test(desc)) continue;
        const m = MES[d[2]], y = m > vm ? vy - 1 : vy;
        const parc = desc.match(/Parcela (\d+)\/(\d+)/);
        last = {data: `${y}-${p2(m)}-${d[1]}`, desc, valor: brl(c.at(-1).s), ...(parc ? {parcela: [+parc[1], +parc[2]]} : {})};
        if (/^IOF de /.test(desc)) last.iof = true;
        if (/^Estorno de |^Ajuste a crédito|^IOF de volta/.test(desc)) last.credito = true;
        f.transacoes.push(last); continue;
      }
      if (last && /^BRL [\d.]+ = USD|^Conversão:/.test(s0)) last.internacional = true;
    }
    const soma = r2(f.transacoes.reduce((s, t) => s + t.valor, 0)), esperado = r2((f.compras || 0) + f.iof + f.outros);
    f.conferido = Math.abs(soma - esperado) < 0.05; f.soma = soma; f.esperado = esperado;
    return f;
  }

  // ---------- Extrato da conta ----------
  const TIPOS = ['Transferência enviada pelo Pix', 'Transferência recebida pelo Pix', 'Transferência Recebida', 'Transferência enviada', 'Transferência de saldo NuInvest',
    'Reembolso recebido pelo Pix', 'Crédito em conta', 'Compra de Ações', 'Venda de Ações', 'Débito automático', 'Pagamento de fatura', 'Pagamento de boleto efetuado',
    'Compra no débito via NuPay', 'Compra no débito', 'Aplicação em investimento', 'Resgate', 'Estorno', 'Rendimento'];
  const RODAPE = /^(Tem alguma dúvida|metropolitanas\)|Caso a solução|disponíveis em|Extrato gerado|CPF |VALORES EM R\$|Movimentações|Saldo (inicial|final)|Rendimento líquido|Total de (entradas|saídas)$|\d{2} DE [A-ZÇ]+ DE \d{4} a )/;
  function lerExtrato(lines) {
    const all = lines.map(txt); const e = {tipo: 'extrato', movs: []};
    const per = all.join('\n').match(/(\d{2}) DE ([A-ZÇ]+) DE (\d{4}) a (\d{2}) DE ([A-ZÇ]+) DE (\d{4})/);
    e.de = `${per[3]}-${p2(MESX[per[2]])}-${per[1]}`; e.ate = `${per[6]}-${p2(MESX[per[5]])}-${per[4]}`;
    const ci = all.findIndex(s => /^CPF /.test(s)); e._titular = ci > 0 ? norm(all[ci - 1]) : '';
    const tot = re => { const l = lines.find(l => l.cells.length >= 2 && re.test(l.cells.at(-2).s)); return l ? brl(l.cells.at(-1).s) : null; };
    e.saldoInicial = tot(/^Saldo inicial$/); e.saldoFinal = tot(/^Saldo final do período$/);
    e.totalEntradas = tot(/^Total de entradas$/); e.totalSaidas = Math.abs(tot(/^Total de saídas$/) || 0);
    let data = null, sentido = null, cur = null, mov = false;
    for (const l of lines) {
      const c = l.cells, s0 = c[0].s, t = txt(l);
      if (s0 === 'Movimentações') { mov = true; continue; }
      if (!mov) continue;
      const d = s0.match(/^(\d{2}) ([A-Z]{3}) (\d{4})$/);
      if (d) { data = `${d[3]}-${p2(MES[d[2]])}-${d[1]}`; cur = null;
        if (c[1]) sentido = /entradas/.test(c[1].s) ? 'in' : /saídas/.test(c[1].s) ? 'out' : sentido; continue; }
      if (/^Total de entradas/.test(s0)) { sentido = 'in'; cur = null; continue; }
      if (/^Total de saídas/.test(s0)) { sentido = 'out'; cur = null; continue; }
      if (RODAPE.test(t) || /^\d+-\d$/.test(t) || norm(t) === e._titular || /^\d+ de \d+$/.test(t)) continue;
      const tipo = TIPOS.find(x => s0.startsWith(x));
      if (tipo && data && isBRL(c.at(-1).s)) {
        cur = {data, sentido, tipo, _txt: c.slice(1, -1).map(x => x.s).join(' ') || s0.slice(tipo.length).trim(), valor: Math.abs(brl(c.at(-1).s))};
        e.movs.push(cur); continue;
      }
      if (cur) { // continuação da linha anterior (nome quebrado, "Open Banking")
        const extra = c.filter(x => x.x > 200).map(x => x.s).join(' '); if (extra) cur._txt += ' ' + extra; }
    }
    for (const m of e.movs) { m.contraparte = contraparte(m._txt); m.propria = !!e._titular && m.contraparte === e._titular;
      if (m.propria) { const b = norm(m._txt).match(/(?:BCO|BANCO) ([A-Z .&]+?)(?: S\.? ?A\.?| \(|  | AGENCIA|$)/); const b2 = !b && norm(m._txt).match(/([A-Z][A-Z&]+(?: [A-Z&]+)*) \(\d{3,4}\)/); // instituição sem "Banco" no nome
        m.contraparte = 'CONTA PROPRIA' + (b ? ' ' + (b[1].trim().startsWith('DO ') ? 'BANCO ' : '') + b[1].trim() : b2 ? ' ' + b2[1].trim() : ''); }
      if (m.tipo === 'Compra de Ações' || m.tipo === 'Venda de Ações') m.ativo = (m._txt.match(/[A-Z]{4}\d{1,2}/) || [])[0];
      delete m._txt; }
    delete e._titular;
    const si = r2(e.movs.filter(m => m.sentido === 'in').reduce((s, m) => s + m.valor, 0)), so = r2(e.movs.filter(m => m.sentido === 'out').reduce((s, m) => s + m.valor, 0));
    e.conferido = Math.abs(si - e.totalEntradas) < 0.05 && Math.abs(so - e.totalSaidas) < 0.05; e.soma = {in: si, out: so};
    return e;
  }

  // ---------- Nota de negociação ----------
  function lerNota(lines) {
    const n = {tipo: 'nota', pregoes: []}; let cur = null, nextData = false, nextNum = false;
    const get = (data, numero) => { let p = n.pregoes.find(p => p.numero === numero && p.data === data);
      if (!p) n.pregoes.push(p = {data, numero, negocios: [], liquido: null, _liq: 0}); return p; };
    let data = null, numero = null;
    for (const l of lines) {
      const c = l.cells, t = txt(l);
      if (nextData) { const d = t.match(/(\d{2})\/(\d{2})\/(\d{4})/); if (d) data = `${d[3]}-${d[2]}-${d[1]}`; nextData = false; }
      if (nextNum) { const m = t.match(/(\d{3,})\s*$/); if (m) { numero = m[1]; cur = get(data, numero); } nextNum = false; }
      if (/Data Pregão/.test(t)) nextData = true;
      if (/Número da nota/.test(t)) nextNum = true;
      if (c[0].s === 'BOVESPA' && c.length >= 7) {
        const dc = c.at(-1).s, valor = brl(c.at(-2).s), preco = brl(c.at(-3).s), qtd = parseInt(c.at(-4).s.replace(/\./g, ''), 10);
        const merc = c[2].s, esp = c[3].s.split(' ')[0];
        const ativo = /FRACIONARIO/.test(merc) ? esp.replace(/F$/, '') : esp;
        cur.negocios.push({cv: c[1].s, mercado: merc, ativo, qtd, preco, valor, dc}); continue;
      }
      const lq = t.match(/Líquido para (\d{2})\/(\d{2})\/(\d{4})\s+([\-−]?)R\$ ([\d.]+,\d{2})/);
      if (lq && cur) cur.liquido = (lq[4] ? -1 : 1) * brl(lq[5]);
      const vl = t.match(/Valor Líquido das Operações\s+([\-−]?)R\$ ([\d.]+,\d{2})/);
      if (vl && cur) cur._liq = (vl[1] ? -1 : 1) * brl(vl[2]);
    }
    for (const p of n.pregoes) { const s = r2(p.negocios.reduce((s, g) => s + (g.cv === 'V' ? g.valor : -g.valor), 0));
      p.conferido = Math.abs(s - p._liq) < 0.05; p.custos = p.liquido != null ? r2(p._liq - p.liquido) : 0; delete p._liq; }
    n.pregoes = n.pregoes.filter(p => p.negocios.length);
    n.conferido = n.pregoes.every(p => p.conferido);
    return n;
  }

  // ---------- Histórico de conversões da Binance ----------
  // dicionário genérico de nomes; moedas fora dele ficam com o código (ex.: "ABC")
  const NOME_CRIPTO = {BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', BNB: 'BNB', XRP: 'XRP', ADA: 'Cardano', DOGE: 'Dogecoin', DOT: 'Polkadot', LTC: 'Litecoin', AVAX: 'Avalanche', LINK: 'Chainlink', TRX: 'TRON', USDT: 'Tether', USDC: 'USD Coin'};
  function lerCripto(lines) {
    const c = {tipo: 'cripto', corretora: 'Binance', conversoes: []};
    const per = lines.map(txt).join('\n').match(/Period\(UTC[^)]*\):\s*(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/);
    if (per) { c.de = per[1]; c.ate = per[2]; }
    for (const l of lines) { const x = l.cells.map(k => k.s);
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(x[0]) || x.length < 6) continue;
      const sell = (x[4] || '').match(/^([\d.]+) ([A-Z0-9]+)$/), buy = (x[5] || '').match(/^([\d.]+) ([A-Z0-9]+)$/);
      if (!sell || !buy) continue;
      c.conversoes.push({quando: x[0], data: x[0].slice(0, 10), par: x[2], vende: {qtd: +sell[1], moeda: sell[2]}, compra: {qtd: +buy[1], moeda: buy[2]}, ok: /Success/i.test(x.at(-1))}); }
    c.conferido = c.conversoes.length > 0;
    return c;
  }

  async function ler(pdfjs, data) {
    const lines = await pdfLines(pdfjs, data); const tipo = detectar(lines);
    if (tipo === 'fatura') return lerFatura(lines);
    if (tipo === 'extrato') return lerExtrato(lines);
    if (tipo === 'nota') return lerNota(lines);
    if (tipo === 'cripto') return lerCripto(lines);
    return {tipo: null};
  }

  // ---------- Documentos -> importação v1 ----------
  // regras: {fatura: 'pagamento'|'compras', limite: número, contrapartes: [{padrao, tipo:'gasto'|'investimento'|'patrimonio'|'ignorar'|'reembolso', classe?, ativo?,
  //   reembolso?: fração 0–1 que volta de cada pagamento, reembolso_fixo?: R$ que volta de cada pagamento (reembolso que cai fora desta conta)}]}
  const SUGERE_INVEST = /CORRETORA|EXCHANGE|BINANCE|MERCADO BITCOIN|FOXBIT|NOVADAX|AVENUE|NOMAD|INTER&CO|WISE|INVESTIMENTOS/;
  const REGRAS_PADRAO = {fatura: 'compras', limite: 3000, contrapartes: [], renomeados: {}};
  // tickers renomeados (ticker antigo -> novo) vêm só de regras.renomeados, dentro do arquivo cifrado
  const RENOMEADOS = {};
  const ymAdd = (s, k) => { const [y, m] = s.split('-').map(Number); const d = new Date(y, m - 1 + k, 1); return ym(d.getFullYear(), d.getMonth() + 1); };
  const mesInteiro = e => e.de.endsWith('-01') && ymAdd(e.de.slice(0, 7), 1) === ymAdd(e.ate.slice(0, 7), 1) && new Date(+e.ate.slice(0, 4), +e.ate.slice(5, 7), 0).getDate() === +e.ate.slice(8);
  const TIPOS_DO = {in: ['entrada', 'reembolso', 'movimentacao', 'ignorar'], out: ['gasto', 'investimento', 'patrimonio', 'movimentacao', 'ignorar']};
  // parte do pagamento que é devolvida depois, noutra conta (reembolso); abate das saídas do mês do pagamento
  const reembDe = (r, v) => !r ? 0 : r.reembolso_fixo > 0 ? Math.min(v, r.reembolso_fixo) : r.reembolso > 0 ? v * Math.min(1, r.reembolso) : 0;
  const regraDe = (regras, cp, sentido) => (regras.contrapartes || []).filter(r => cp && cp.includes(norm(r.padrao)) && (!r.sentido || r.sentido === sentido) && (!sentido || TIPOS_DO[sentido].includes(r.tipo))).sort((a, b) => norm(b.padrao).length - norm(a.padrao).length)[0]; // a mais específica vence

  // decisoes: {[id]: {tipo, classe?, ativo?, valor?}} escolhidas pelo usuário na revisão
  function montar(docs, S, regras = REGRAS_PADRAO, decisoes = {}) {
    regras = {...REGRAS_PADRAO, ...regras};
    const out = {versao: 1, meses: [], faturas: [], aportes: [], posicoes: [], importados: []};
    const revisar = [], resumo = [], avisos = [];
    const ja = new Set(S.importados || []);
    const extratos = [];
    for (const e of docs.filter(d => d.tipo === 'extrato').sort((a, b) => a.de.localeCompare(b.de))) {
      const o = extratos.find(x => e.de <= x.ate && x.de <= e.ate);
      if (o) { avisos.push(`Extrato de ${e.de} a ${e.ate} se sobrepõe ao de ${o.de} a ${o.ate}; ignorei o segundo para não contar duas vezes.`); continue; }
      extratos.push(e); }
    const faturas = docs.filter(d => d.tipo === 'fatura'), notas = docs.filter(d => d.tipo === 'nota'), criptos = docs.filter(d => d.tipo === 'cripto');
    // Pix para corretora de cripto não vira aporte quando o histórico de conversões cobre a data (o aporte sai das conversões)
    // a compra de cripto já registrada (histórico importado) também cobre o Pix: mesma data ± 3 dias
    const cobertoCripto = data => criptos.some(c => c.de && data >= c.de && data <= c.ate) ||
      (S.aportes || []).some(a => a.classe === 'Reserva de valor' && Math.abs(new Date(a.data) - new Date(data)) <= 3 * 864e5);
    const semCripto = [];
    // devoluções: saída e entrada do mesmo terceiro com o mesmo valor em até 60 dias se anulam
    const devolvido = new Set();
    // vendas nas notas: o dinheiro volta pela NuInvest e não é renda
    const resgates = new Set();
    for (const nt of notas) for (const p of nt.pregoes) { const v = r2(p.negocios.filter(g => g.cv === 'V').reduce((s, g) => s + g.valor, 0)); if (!v) continue;
      for (const e of extratos) for (const m of e.movs) if (!resgates.has(m) && m.sentido === 'in' && /NuInvest/.test(m.tipo) && Math.abs(m.valor - v) <= Math.max(5, v * 0.01)) {
        const dd = (new Date(m.data) - new Date(p.data)) / 864e5; if (dd >= 0 && dd <= 7) { resgates.add(m); avisos.push(`Venda de ${p.data}: ${m.valor.toLocaleString('pt-BR', {minimumFractionDigits: 2})} voltaram para a conta em ${m.data} e não contam como entrada. O aporte do mês é o das compras.`); } } }
    for (const e of extratos) for (const o of e.movs) { if (o.sentido !== 'out' || o.propria || !o.contraparte || /Pagamento de fatura|Ações|NuInvest/.test(o.tipo)) continue;
      for (const e2 of extratos) for (const i of e2.movs) { if (i.sentido !== 'in' || i.propria || devolvido.has(i) || devolvido.has(o) || i.contraparte !== o.contraparte || Math.abs(i.valor - o.valor) > 0.005) continue;
        const dd = Math.abs(new Date(i.data) - new Date(o.data)) / 864e5; if (dd <= 60) { devolvido.add(o); devolvido.add(i); } } }
    for (const d of docs) if (d.conferido === false) avisos.push(`${d.tipo} ${d.vencimento || d.de || ''}: a soma dos lançamentos não bate com o total do PDF. Confira antes de aplicar.`);

    // 1) extratos: gastos por mês, fatura paga no mês, investimentos via Pix
    const porMes = {};
    const M = k => porMes[k] = porMes[k] || {gasto: 0, fatura: 0, reemb: 0, reembFora: 0, credito: 0, propriaOut: 0, invest: 0, entrada: 0, itens: []};
    for (const e of extratos) {
      if (!mesInteiro(e)) avisos.push(`Extrato de ${e.de} a ${e.ate} não cobre um mês inteiro; usei só para aportes.`);
      e.movs.forEach((m, i) => {
        const k = m.data.slice(0, 7), mm = M(k), id = `ext:${m.data}:${m.tipo}:${m.contraparte}:${m.valor}:${i}`;
        const dec = decisoes[id], regra = regraDe(regras, m.contraparte, m.sentido);
        if (m.tipo === 'Pagamento de fatura') { mm.fatura += m.valor; return; }
        if (devolvido.has(m) && !dec) { mm.devolvido = (mm.devolvido || 0) + m.valor; return; }
        if (/NuInvest|Compra de Ações|Venda de Ações|Aplicação em investimento|Resgate/.test(m.tipo)) { // corretora: compras vêm pelas notas
          if (m.tipo === 'Aplicação em investimento' && m.sentido === 'out') { // aplicação fora das notas (renda fixa, fundo): pergunta o que é
            const t = dec?.tipo || regra?.tipo, cl = dec?.classe || regra?.classe;
            if (t === 'investimento' && cl) out.aportes.push({data: m.data, ativo: dec?.ativo || regra?.ativo || 'Aplicação', classe: cl, valor: m.valor, origem: dec ? 'revisao' : 'extrato'});
            else if (!t) revisar.push({id, data: m.data, sentido: m.sentido, tipoMov: m.tipo, contraparte: m.contraparte || 'Aplicação NuInvest', valor: m.valor, sugestao: 'movimentacao', motivo: 'Caixinha ou RDB: reserva (movimentação) ou investimento?'});
            return; }
          if (m.sentido === 'in' && m.tipo === 'Compra de Ações') { mm.estorno = (mm.estorno || 0) + m.valor; return; } // sobra da reserva da compra, já descontada na nota
          if (m.sentido === 'in' && resgates.has(m)) { mm.resgate = (mm.resgate || 0) + m.valor; return; }
          if (m.sentido === 'in' && /^(Resgate|Venda de Ações)/.test(m.tipo)) { mm.resgate = (mm.resgate || 0) + m.valor; return; }   // volta de investimento, não é renda
          if (m.sentido === 'in') mm.entrada += m.valor; return; }
        const base = {id, data: m.data, sentido: m.sentido, tipoMov: m.tipo, contraparte: m.contraparte, valor: m.valor};
        if (m.propria) {
          if (m.sentido === 'out') { const t = dec?.tipo || regra?.tipo || (SUGERE_INVEST.test(m.contraparte) ? (revisar.push({...base, sugestao: 'investimento', motivo: 'sua conta em corretora: parece investimento'}), 'movimentacao')   // aporte só depois da decisão (com classe)
              : m.valor >= regras.limite ? (revisar.push({...base, sugestao: 'movimentacao', motivo: 'transferência para outra conta sua'}), 'movimentacao') : 'movimentacao');
            const cl = dec?.classe || regra?.classe;
            if (t === 'gasto') { mm.gasto += m.valor; mm.itens.push({...base, tipo: 'gasto'}); return; }
            if (t === 'investimento' && (regra?.cripto || dec?.cripto)) { if (!cobertoCripto(m.data)) semCripto.push(m.data); } // cripto: aporte sai das conversões
            else if (t === 'investimento' && cl) out.aportes.push({data: m.data, ativo: dec?.ativo || regra?.ativo || 'Transferência', classe: cl, valor: m.valor, origem: dec ? 'revisao' : 'extrato'});
            mm.propriaOut += m.valor; return; }
          // a maior transferência própria recebida no mês é a renda; as outras pedem revisão
          const maior = e.movs.filter(x => x.propria && x.sentido === 'in' && x.data.slice(0, 7) === k).reduce((a, x) => x.valor > a.valor ? x : a, {valor: -1});
          const t = dec?.tipo || regra?.tipo || (maior === m ? 'entrada' : (revisar.push({...base, sugestao: 'movimentacao', motivo: 'transferência de outra conta sua'}), 'movimentacao'));
          if (t === 'entrada') mm.entrada += m.valor; else if (t === 'reembolso') mm.reemb += m.valor; return; }
        if (m.tipo === 'Crédito em conta') { mm.credito += m.valor; mm.entrada += m.valor; return; }
        if (m.sentido === 'out') {
          let tipo = dec?.tipo || regra?.tipo, classe = dec?.classe || regra?.classe, ativo = dec?.ativo || regra?.ativo;
          if (!tipo) {
            if (SUGERE_INVEST.test(m.contraparte)) { revisar.push({...base, sugestao: 'investimento', motivo: 'parece investimento'}); tipo = 'investimento?'; }
            else if (m.valor >= regras.limite) { revisar.push({...base, sugestao: 'gasto', motivo: `acima de R$ ${regras.limite.toLocaleString('pt-BR')}`}); tipo = 'gasto'; }
            else tipo = 'gasto';
          }
          if (tipo === 'gasto') { mm.gasto += m.valor; mm.reembFora += reembDe(regra, m.valor); }
          if (tipo === 'investimento') { if (!classe) { if (!revisar.some(r => r.id === id)) revisar.push({...base, sugestao: 'investimento', motivo: 'falta a classe'}); }
            else if (regra?.cripto || dec?.cripto) { if (!cobertoCripto(m.data)) semCripto.push(m.data); }   // aporte de cripto sai das conversões, nunca do Pix
            else out.aportes.push({data: m.data, ativo: ativo || m.contraparte, classe, valor: m.valor, origem: dec ? 'revisao' : 'extrato'}); mm.invest += m.valor; }
          if (tipo !== 'investimento?' && tipo !== 'investimento') mm.itens.push({...base, tipo});
        } else {
          let tipo = dec?.tipo || regra?.tipo;
          if (!tipo) { revisar.push({...base, sugestao: 'entrada', motivo: m.tipo.startsWith('Reembolso') ? 'reembolso recebido' : 'entrada de terceiro'}); tipo = 'entrada'; }
          if (tipo === 'reembolso') mm.reemb += m.valor;
          if (tipo === 'entrada') mm.entrada += m.valor;
        }
      });
    }
    if (semCripto.length) avisos.push(`${semCripto.length} ${semCripto.length === 1 ? 'Pix para cripto sem' : 'Pix para cripto sem'} a conversão correspondente (${semCripto.join(', ')}). Mande o histórico de conversões desse período para virar aporte.`);
    // 2) faturas: valor pelo pagamento no extrato; sem extrato, pelo total do PDF
    const fat = {};
    for (const [k, mm] of Object.entries(porMes)) if (mm.fatura) fat[k] = mm.fatura;
    for (const f of faturas) { const k = f.vencimento.slice(0, 7); if (fat[k] == null && f.total != null && f.total >= 0) fat[k] = f.total;
      const top = f.transacoes.filter(t => !t.credito && !t.iof).sort((a, b) => b.valor - a.valor).slice(0, 3);
      resumo.push({tipo: 'fatura', mes: k, total: f.total, compras: f.compras, n: f.transacoes.length, conferido: f.conferido,
        maiores: top.map(t => ({data: t.data, desc: t.desc, valor: t.valor})), parcelas: f.transacoes.filter(t => t.parcela).map(t => ({desc: t.desc, parcela: t.parcela, valor: t.valor}))}); }
    const mesDaFatura = k => regras.fatura === 'compras' ? ymAdd(k, -1) : k;
    for (const [k, v] of Object.entries(fat).sort()) out.faturas.push({mes: mesDaFatura(k), valor: Math.round(v)});

    // 3) meses: saídas = gastos do extrato − reembolsos + fatura do mês (pela regra)
    const fatPorMes = Object.fromEntries(out.faturas.map(f => [f.mes, f.valor]));
    for (const e of extratos.filter(mesInteiro)) {
      const k = e.de.slice(0, 7), mm = M(k), fk = fatPorMes[k];
      if (fk == null) { const vk = regras.fatura === 'compras' ? ymAdd(k, 1) : k, [vy, vm] = vk.split('-');
        const mmm = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'][+vm - 1];
        avisos.push(`${k}: falta a fatura que vence em ${mmm}/${vy} (${regras.fatura === 'compras' ? 'compras deste mês' : 'paga neste mês'}). Importe-a quando sair; até lá o mês fica de fora.`); continue; }
      const reembolso = r2(mm.reemb + mm.reembFora), saidas = Math.round(mm.gasto - reembolso + fk), old = (S.meses || []).find(x => x.mes === k);
      const entradas = Math.round(mm.entrada);
      out.meses.push({mes: k, saidas, entradas, ...(reembolso > 0 ? {reembolso} : {})});
      resumo.push({tipo: 'mes', mes: k, saidas, entradas, logSaidas: old?.saidas ?? null, logEntradas: old?.entradas ?? null, gastoConta: r2(mm.gasto), fatura: fk, reembolsos: r2(mm.reemb + mm.reembFora), creditos: r2(mm.credito), paraContasProprias: r2(mm.propriaOut), investimentoPix: r2(mm.invest),
        maioresGastos: mm.itens.filter(x => x.tipo === 'gasto').sort((a, b) => b.valor - a.valor).slice(0, 3).map(x => ({data: x.data, contraparte: x.contraparte, valor: x.valor}))});
    }

    // 3b) troca de regra "mês do pagamento" -> "mês das compras": ajusta o histórico que não tem PDF.
    // Saídas antigas = gastos(M) + fatura paga em M; passam a ser gastos(M) + fatura paga em M+1.
    if (regras.fatura === 'compras' && (S.regras || {}).fatura === 'pagamento') {
      const pago = Object.fromEntries((S.faturas || []).map(f => [f.mes, f.valor]));
      for (const [k, v] of Object.entries(fat)) pago[k] = Math.round(v);   // pagamentos vistos nos PDFs
      const cobertos = new Set(out.meses.map(m => m.mes)); let n = 0; const sem = [];
      for (const m of S.meses || []) { if (cobertos.has(m.mes)) continue; const a = pago[m.mes], b = pago[ymAdd(m.mes, 1)];
        if (a == null || b == null) { sem.push(m.mes); continue; }
        out.meses.push({mes: m.mes, saidas: Math.round(m.saidas - a + b)}); n++; }
      if (sem.length) avisos.push(`${sem.length} ${sem.length === 1 ? 'mês antigo ficou' : 'meses antigos ficaram'} como estava (sem faturas registradas): ${sem[0]}${sem.length > 1 ? ' a ' + sem.at(-1) : ''}.`);
      const notaDe = Object.fromEntries((S.faturas || []).filter(f => f.nota).map(f => [f.mes, f.nota]));
      out.faturas = Object.entries(pago).sort().map(([k, v]) => ({mes: ymAdd(k, -1), valor: v, ...(notaDe[k] ? {nota: notaDe[k]} : {})}));
      out.faturas_substituir = true;
      resumo.push({tipo: 'migracao', meses: n});
      avisos.push(`Fatura passa a contar no mês das compras: ${n} ${n === 1 ? 'mês antigo ajustado' : 'meses antigos ajustados'} pelas faturas já registradas.`);
    }

    // 4) notas: aportes por ativo e posições recalculadas a partir das atuais
    const pos = new Map((S.posicoes || []).map(p => [norm(p.ativo), {...p}]));
    // posições digitadas numa data já incluem as compras até ali: essas compras viram só aporte
    const fotoPos = (S.meta || {}).posicoes_em || '';
    const jaNaPosicao = data => fotoPos && data <= fotoPos; let soAporte = 0;
    const classeDe = a => pos.get(norm(a))?.classe || (/\d{2}$/.test(a) && /11$/.test(a) ? 'FIIs' : /3[2-5]$/.test(a) ? 'BDR' : 'Ações');
    for (const nt of notas) for (const p of nt.pregoes) {
      const id = `nota:${p.numero}:${p.data}`;
      const repetida = ja.has(id);   // aporte continua saindo (o Importar ignora repetidos); a carteira não muda de novo
      if (repetida) avisos.push(`Nota ${p.numero} de ${p.data} já importada antes; carteira não muda de novo.`); else { out.importados.push(id); ja.add(id); }
      const porAtivo = {};
      const ren = {...RENOMEADOS, ...(regras.renomeados || {})};
      for (const g0 of p.negocios) { const g = ren[g0.ativo] ? {...g0, ativo: ren[g0.ativo]} : g0; if (g !== g0 && !avisos.some(a => a.startsWith(g0.ativo + ' '))) avisos.push(`${g0.ativo} agora é ${g.ativo}; somei na posição de ${g.ativo}.`); const a = porAtivo[g.ativo] = porAtivo[g.ativo] || {qC: 0, vC: 0, qV: 0, vV: 0}; if (g.cv === 'C') { a.qC += g.qtd; a.vC += g.valor; } else { a.qV += g.qtd; a.vV += g.valor; } }
      for (const [ativo, a] of Object.entries(porAtivo)) {
        const classe = classeDe(ativo), k = norm(ativo);
        if (classe === 'BDR') avisos.push(`${ativo} parece BDR (${p.data}).`);
        if (a.qC) out.aportes.push({data: p.data, ativo, classe, valor: r2(a.vC), origem: 'nota'});
        if (repetida) continue;
        if (jaNaPosicao(p.data)) { if (a.qC) soAporte++; continue; }   // venda antiga também não mexe na carteira, mas não é compra
        let cur = pos.get(k);
        if (!cur) { if (!a.qC) { avisos.push(`Venda de ${ativo} em ${p.data}, mas o ativo não está na carteira.`); continue; }
          cur = {ativo, classe, qtd: 0, pm: 0, variacao: 0, proventos: 0, moeda: 'BRL'}; pos.set(k, cur); }
        if (cur.qtd == null) { avisos.push(`${ativo} está na carteira só com valor; atualize à mão.`); continue; }
        if (a.qC) { cur.pm = r2((cur.qtd * cur.pm + a.vC) / (cur.qtd + a.qC)); cur.qtd += a.qC; }
        if (a.qV) { cur.qtd = Math.max(0, cur.qtd - a.qV); if (cur.qtd === 0) avisos.push(`${ativo} zerado pela venda de ${p.data}.`); }
        cur._mudou = true;
      }
    }
    // 5) cripto: conversões BRL -> moeda viram aporte em "Reserva de valor"
    for (const c of criptos) for (const v of c.conversoes) {
      if (!v.ok) continue; const id = `cripto:${c.corretora}:${v.quando}:${v.par}`;
      const repetida = ja.has(id); if (!repetida) { out.importados.push(id); ja.add(id); }
      const ativoNome = m => NOME_CRIPTO[m] || m;
      if (v.vende.moeda === 'BRL') { const ativo = ativoNome(v.compra.moeda), k = norm(ativo), valor = r2(v.vende.qtd);
        out.aportes.push({data: v.data, ativo, classe: 'Reserva de valor', valor, origem: 'cripto'});
        if (repetida) continue;
        if (jaNaPosicao(v.data)) { soAporte++; continue; }
        let cur = pos.get(k); if (!cur) { cur = {ativo, classe: 'Reserva de valor', valor: 0}; pos.set(k, cur); }
        if (cur.qtd != null) { cur.pm = r2((cur.qtd * cur.pm + valor) / (cur.qtd + v.compra.qtd)); cur.qtd = +(cur.qtd + v.compra.qtd).toFixed(8); }
        else { cur.valor = r2((cur.valor || 0) + valor); cur._somaCusto = true; }
        cur._mudou = true; }
      else if (v.compra.moeda === 'BRL') avisos.push(`Venda de ${v.vende.qtd} ${v.vende.moeda} em ${v.data}: atualize a posição à mão.`);
      else avisos.push(`Troca de ${v.vende.moeda} por ${v.compra.moeda} em ${v.data}: atualize as posições à mão.`);
    }
    if (soAporte) avisos.push(`${soAporte} ${soAporte === 1 ? 'compra anterior' : 'compras anteriores'} a ${fotoPos.split('-').reverse().join('/')} (data das posições digitadas) entraram só como aporte, sem mexer na carteira.`);
    for (const p of pos.values()) if (p._somaCusto) { delete p._somaCusto; avisos.push(`${p.ativo}: somei o valor comprado ao valor da posição. Atualize pelo preço de hoje quando puder.`); }
    // aportes reais substituem os registrados no período coberto pelos extratos
    if (extratos.length) { out.aportes_periodo = {de: extratos.map(e => e.de).sort()[0], ate: extratos.map(e => e.ate).sort().at(-1)};
      out.aportes_periodos = extratos.map(e => ({de: e.de, ate: e.ate})); }
    for (const p of pos.values()) if (p._mudou) { delete p._mudou; out.posicoes.push(p.qtd === 0 ? {ativo: p.ativo, classe: p.classe, qtd: 0} : p); }
    if (notas.length) resumo.push({tipo: 'notas', pregoes: notas.reduce((s, n) => s + n.pregoes.length, 0), compras: r2(out.aportes.filter(a => a.classe !== undefined).reduce((s, a) => s + a.valor, 0))});

    if (criptos.length) resumo.push({tipo: 'cripto', conversoes: criptos.reduce((s, c) => s + c.conversoes.length, 0)});
    for (const k of Object.keys(out)) if (Array.isArray(out[k]) && !out[k].length && k !== 'aportes') delete out[k];
    if (!out.aportes.length && !out.aportes_periodo) delete out.aportes;
    return {json: out, revisar, resumo, avisos};
  }

  const api = {pdfLines, detectar, lerFatura, lerExtrato, lerNota, lerCripto, ler, montar, REGRAS_PADRAO, TIPOS_DO, _norm: norm};
  root.LeitorPDF = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
