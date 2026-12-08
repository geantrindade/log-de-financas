// Dados fictícios: exercita montar() sem PDFs reais.
// Rode com `node tests/mock.test.js` ou, sem Node, pelo navegador com `python tests/rodar.py`.
const L = require('../leitor-pdf.js'); const out = []; const ok = (c, m) => out.push((c ? 'OK  ' : 'FAIL') + ' ' + m);
const S = {meses: [{mes: '2030-01', saidas: 1000, entradas: 5000}], faturas: [], aportes: [], importados: ['nota:9:2030-01-05'],
  posicoes: [{ativo: 'AAAA3', classe: 'Ações', qtd: 10, pm: 10, variacao: 0, proventos: 0, moeda: 'BRL'}], classes: [{nome: 'Ações'}, {nome: 'Stocks'}]};
const mov = (data, sentido, tipo, contraparte, valor, propria=false) => ({data, sentido, tipo, contraparte, valor, propria});
const ext = (de, ate, movs) => ({tipo: 'extrato', de, ate, movs, conferido: true});
const docs = [
  ext('2030-01-01', '2030-01-31', [mov('2030-01-02','in','Transferência recebida pelo Pix','CONTA PROPRIA BANCO X',5000,true), mov('2030-01-03','out','Transferência enviada pelo Pix','LOJA',200),
    mov('2030-01-10','out','Pagamento de fatura','',800), mov('2030-01-11','in','Reembolso recebido pelo Pix','FULANO',50), mov('2030-01-12','out','Transferência enviada pelo Pix','CORRETORA Y',1000),
    mov('2030-01-13','in','Crédito em conta','',7), mov('2030-01-14','out','Transferência enviada pelo Pix','CONTA PROPRIA BANCO Z',4000,true)]),
  ext('2030-02-01', '2030-02-28', [mov('2030-02-02','in','Transferência recebida pelo Pix','CONTA PROPRIA BANCO X',5100,true), mov('2030-02-10','out','Pagamento de fatura','',900)]),
  ext('2030-03-01', '2030-03-15', [mov('2030-03-02','out','Transferência enviada pelo Pix','LOJA',10)]),
  {tipo: 'fatura', vencimento: '2030-03-10', total: 700, compras: 700, transacoes: [{data:'2030-02-20', desc:'X', valor:700}], conferido: true},
  {tipo: 'nota', conferido: true, pregoes: [
    {data: '2030-01-05', numero: '9', negocios: [{cv:'C', ativo:'AAAA3', qtd:10, valor:100}], conferido: true},
    {data: '2030-02-05', numero: '10', negocios: [{cv:'C', ativo:'AAAA3', qtd:10, valor:300}, {cv:'C', ativo:'BBBB11', qtd:1, valor:100}, {cv:'V', ativo:'ZZZZ3', qtd:5, valor:50}], conferido: true}]},
  {tipo: 'fatura', vencimento: '2030-04-10', total: -20, compras: 0, transacoes: [], conferido: false}];
let r = L.montar(docs, S, {fatura: 'pagamento', contrapartes: []});
const m = k => r.json.meses.find(x => x.mes === k);
ok(m('2030-01').saidas === 200 + 800, 'jan: gasto + fatura paga no mês (sem investimento nem conta própria)');
ok(m('2030-01').entradas === 5000 + 50 + 7, 'jan: renda + reembolso sugerido como entrada + crédito');
ok(r.revisar.some(x => /CORRETORA/.test(x.contraparte) && x.sugestao === 'investimento'), 'corretora sugerida como investimento');
ok(r.revisar.some(x => x.contraparte === 'CONTA PROPRIA BANCO Z' && x.sugestao === 'movimentacao'), 'saída grande para conta própria vai para revisão');
ok(m('2030-02').saidas === 900 && m('2030-02').entradas === 5100, 'mês novo ganha entradas do extrato');
ok(!m('2030-03'), 'extrato parcial não vira mês');
ok(r.avisos.some(a => /não cobre um mês inteiro/.test(a)), 'aviso de extrato parcial');
ok(r.json.faturas.some(f => f.mes === '2030-03' && f.valor === 700), 'fatura sem extrato usa total do PDF');
ok(!r.json.faturas.some(f => f.mes === '2030-04'), 'fatura com total negativo não entra');
ok(r.avisos.some(a => /soma dos lançamentos não bate/.test(a)), 'aviso de soma que não bate');
ok(r.avisos.some(a => /Nota 9 .* já importada/.test(a)), 'nota repetida não mexe na carteira');
const A = r.json.posicoes.find(p => p.ativo === 'AAAA3'); ok(A.qtd === 20 && A.pm === 20, 'pm recalculado (10×10 + 300) ÷ 20 = 20');
ok(r.json.posicoes.find(p => p.ativo === 'BBBB11').classe === 'FIIs', 'ticker 11 novo vira FII');
ok(r.avisos.some(a => /Venda de ZZZZ3/.test(a)), 'venda de ativo fora da carteira avisada');
ok(r.json.importados.length === 1 && r.json.importados[0] === 'nota:10:2030-02-05', 'só a nota nova é registrada');
// decisões e regras
const idC = r.revisar.find(x => /CORRETORA/.test(x.contraparte)).id, idR = r.revisar.find(x => x.contraparte === 'FULANO').id;
r = L.montar(docs, S, {fatura: 'pagamento', contrapartes: []}, {[idC]: {tipo: 'investimento', classe: 'Stocks', ativo: 'ETF'}, [idR]: {tipo: 'reembolso'}});
ok(r.json.aportes.some(a => a.ativo === 'ETF' && a.classe === 'Stocks' && a.valor === 1000), 'decisão vira aporte');
ok(r.json.meses.find(x => x.mes === '2030-01').saidas === 950 && r.json.meses.find(x => x.mes === '2030-01').entradas === 5007, 'reembolso abate das saídas e sai das entradas');
r = L.montar(docs, S, {fatura: 'compras', contrapartes: [{padrao: 'corretora y', tipo: 'investimento', classe: 'Stocks'}]});
ok(!r.revisar.some(x => /CORRETORA/.test(x.contraparte)), 'regra salva tira o item da revisão');
ok(r.json.faturas.some(f => f.mes === '2029-12' && f.valor === 800), 'regra das compras: fatura paga em jan conta em dez');
ok(r.avisos.some(a => /^2030-02: falta a fatura/.test(a)) === false && r.json.meses.find(x => x.mes === '2030-01').saidas === 200 + 900, 'regra das compras: jan usa a fatura paga em fev');
ok(!JSON.stringify(r.json).match(/CPF|Agência|Conta:/), 'JSON sem CPF, agência ou conta');
{ const semMar = docs.filter(d => d.vencimento !== '2030-03-10');
  ok(L.montar(semMar, S, {fatura: 'compras', contrapartes: []}).avisos.includes('2030-02: falta a fatura que vence em mar/2030 (compras deste mês). Importe-a quando sair; até lá o mês fica de fora.'), 'aviso diz qual fatura falta (regra das compras)'); }
// novidades de 28/11: mês das compras com histórico, devoluções, cripto, data da carteira, ticker renomeado
const S2 = {meta: {posicoes_em: '2030-02-01'}, meses: [{mes: '2029-11', saidas: 3000, entradas: 5000}, {mes: '2029-12', saidas: 3500, entradas: 5000}, {mes: '2030-01', saidas: 1000, entradas: 5000}],
  faturas: [{mes: '2029-11', valor: 400}, {mes: '2029-12', valor: 500, nota: 'presentes'}, {mes: '2030-01', valor: 800}], aportes: [{data: '2030-01-10', ativo: 'X', classe: 'Ações', valor: 4321}, {data: '2029-12-10', ativo: 'Y', classe: 'Ações', valor: 4321}],
  posicoes: [{ativo: 'NOVO3', classe: 'Ações', qtd: 5, pm: 10, variacao: 0}, {ativo: 'Bitcoin', classe: 'Reserva de valor', valor: 1000}], classes: [], regras: {fatura: 'pagamento', contrapartes: [{padrao: 'PONTE CRIPTO', tipo: 'investimento', classe: 'Reserva de valor', ativo: 'Binance', cripto: true}]}};
const docs2 = [
  ext('2030-01-01', '2030-01-31', [mov('2030-01-02','in','Transferência recebida pelo Pix','CONTA PROPRIA BANCO X',5000,true), mov('2030-01-03','out','Transferência enviada pelo Pix','LOJA',200),
    mov('2030-01-10','out','Pagamento de fatura','',800), mov('2030-01-15','out','Transferência enviada pelo Pix','AMIGA',600), mov('2030-01-20','in','Reembolso recebido pelo Pix','AMIGA',600),
    mov('2030-01-21','out','Transferência enviada pelo Pix','PONTE CRIPTO',1000), mov('2030-01-22','out','Transferência enviada pelo Pix','PONTE CRIPTO',500)]),
  ext('2030-02-01', '2030-02-28', [mov('2030-02-02','in','Transferência recebida pelo Pix','CONTA PROPRIA BANCO X',5000,true), mov('2030-02-10','out','Pagamento de fatura','',900)]),
  {tipo: 'cripto', corretora: 'Binance', de: '2030-01-21', ate: '2030-02-28', conferido: true, conversoes: [
    {quando: '2030-01-21 10:00:00', data: '2030-01-21', par: 'BTCBRL', vende: {qtd: 700, moeda: 'BRL'}, compra: {qtd: 0.002, moeda: 'BTC'}, ok: true},
    {quando: '2030-02-05 10:00:00', data: '2030-02-05', par: 'ETHBRL', vende: {qtd: 300, moeda: 'BRL'}, compra: {qtd: 0.02, moeda: 'ETH'}, ok: true}]},
  {tipo: 'nota', conferido: true, pregoes: [{data: '2030-01-05', numero: '1', negocios: [{cv:'C', ativo:'VELHO3', qtd:10, valor:100}], conferido: true},
    {data: '2030-02-06', numero: '2', negocios: [{cv:'C', ativo:'VELHO3', qtd:5, valor:50}], conferido: true}]}];
r = L.montar(docs2, S2, {fatura: 'compras', contrapartes: S2.regras.contrapartes, renomeados: {VELHO3: 'NOVO3'}});
const g = k => r.json.meses.find(x => x.mes === k);
ok(g('2030-01').saidas === 200 + 900, 'compras: jan = gastos + fatura paga em fev; devolução anulada; cripto fora');
ok(g('2030-01').entradas === 5000, 'devolução não vira entrada');
ok(g('2029-12').saidas === 3500 - 500 + 800 && g('2029-11').saidas === 3000 - 400 + 500, 'histórico sem PDF ajustado: saídas − fatura do mês + fatura seguinte');
ok(r.json.faturas_substituir && r.json.faturas.find(x => x.mes === '2029-11').nota === 'presentes', 'faturas trocam de mês e levam a nota');
ok(r.json.aportes.filter(a => a.ativo === 'Binance').length === 0, 'Pix para cripto nunca vira aporte (vem das conversões)');
{ const rs = L.montar(docs2.filter(d => d.tipo !== 'cripto'), S2, {fatura: 'compras', contrapartes: S2.regras.contrapartes});
  ok(rs.avisos.some(a => /Pix para cripto sem a conversão correspondente \(2030-01-21, 2030-01-22\)/.test(a)) && !rs.json.aportes.some(a => a.classe === 'Reserva de valor'), 'Pix de cripto sem conversão gera aviso e nenhum aporte'); }
ok(r.json.aportes.some(a => a.ativo === 'Bitcoin' && a.valor === 700) && r.json.aportes.some(a => a.ativo === 'Ethereum' && a.valor === 300), 'conversões viram aportes por moeda');
ok(!r.json.posicoes.some(p => p.ativo === 'Bitcoin'), 'compra de cripto antes da data da carteira não mexe na posição');
ok(r.json.posicoes.find(p => p.ativo === 'Ethereum')?.valor === 300, 'compra depois da data da carteira entra na posição');
ok(r.json.posicoes.find(p => p.ativo === 'NOVO3')?.qtd === 10 && !r.json.posicoes.some(p => p.ativo === 'VELHO3'), 'ticker renomeado soma no novo; nota antiga só vira aporte');
ok(r.json.aportes_periodo.de === '2030-01-01' && r.json.aportes_periodo.ate === '2030-02-28', 'período dos aportes reais');
const S3 = {...S2, importados: r.json.importados};
const r2 = L.montar(docs2, S3, {fatura: 'compras', contrapartes: S2.regras.contrapartes, renomeados: {VELHO3: 'NOVO3'}});
ok(r2.json.aportes.length === r.json.aportes.length && !(r2.json.posicoes || []).length, 'reimportar: mesmos aportes, carteira sem mudança');
// cenário 3: corretora (estorno, venda, aplicação fora das notas) e cripto por conta própria
{ const S4 = {meta: {posicoes_em: '2031-02-01'}, meses: [], faturas: [], importados: [], posicoes: [{ativo: 'CCCC3', classe: 'Ações', qtd: 10, pm: 10}],
    aportes: [{data: '2031-01-10', ativo: 'Bitcoin', classe: 'Reserva de valor', valor: 500, origem: 'historico'}],
    regras: {fatura: 'pagamento', contrapartes: [{padrao: 'CONTA PROPRIA BANCO X', tipo: 'entrada'}, {padrao: 'CONTA PROPRIA CRIPTOX', tipo: 'investimento', classe: 'Reserva de valor', ativo: 'Corretora', cripto: true}]}};
  const d4 = [ext('2031-01-01', '2031-01-31', [
      mov('2031-01-02', 'in', 'Transferência recebida pelo Pix', 'CONTA PROPRIA BANCO X', 5000, true),
      mov('2031-01-07', 'out', 'Pagamento de fatura', undefined, 300),
      mov('2031-01-05', 'out', 'Compra de Ações', undefined, 1000), mov('2031-01-06', 'in', 'Compra de Ações', undefined, 12),
      mov('2031-01-07', 'in', 'Transferência de saldo NuInvest', undefined, 395), mov('2031-01-15', 'in', 'Transferência de saldo NuInvest', undefined, 3),
      mov('2031-01-08', 'out', 'Aplicação em investimento', undefined, 800),
      mov('2031-01-10', 'out', 'Transferência enviada pelo Pix', 'CONTA PROPRIA CRIPTOX', 500, true),
      mov('2031-01-25', 'out', 'Transferência enviada pelo Pix', 'CONTA PROPRIA CRIPTOX', 600, true)]),
    {tipo: 'nota', conferido: true, pregoes: [{data: '2031-01-05', numero: '77', conferido: true, liquido: -588, negocios: [
      {cv: 'C', mercado: 'VISTA', ativo: 'CCCC3', qtd: 10, preco: 98.8, valor: 988, dc: 'D'}, {cv: 'V', mercado: 'VISTA', ativo: 'DDDD3', qtd: 4, preco: 100, valor: 400, dc: 'C'}]}]}];
  let r4 = L.montar(d4, S4, S4.regras); const j4 = r4.json.meses.find(x => x.mes === '2031-01');
  ok(j4.entradas === 5003, 'sobra da compra e dinheiro da venda não são entrada; provento é');
  ok(r4.avisos.some(a => /Venda de 2031-01-05: 395/.test(a)), 'venda avisada com o valor que voltou');
  ok(!r4.json.aportes.some(a => a.classe === 'Reserva de valor'), 'Pix para conta própria de cripto não vira aporte');
  ok(r4.avisos.some(a => /\(2031-01-25\)/.test(a)) && !r4.avisos.some(a => /2031-01-10/.test(a)), 'Pix próprio de cripto sem compra registrada é avisado; com compra, não');
  const ap = r4.revisar.find(x => x.tipoMov === 'Aplicação em investimento');
  ok(ap && ap.sugestao === 'movimentacao' && !r4.json.aportes.some(a => a.valor === 800), 'aplicação fora das notas (Caixinha, RDB) vai para revisão como reserva, sem aporte');
  r4 = L.montar(d4, S4, S4.regras, {[ap.id]: {tipo: 'investimento', classe: 'Renda fixa', ativo: 'CDB'}});
  ok(r4.json.aportes.some(a => a.ativo === 'CDB' && a.classe === 'Renda fixa' && a.valor === 800), 'aplicação decidida vira aporte');
  ok(r4.json.aportes.some(a => a.ativo === 'CCCC3' && a.valor === 988) && r4.json.meses.find(x => x.mes === '2031-01').saidas === 300, 'compra da nota vira aporte e nada disso é saída (só a fatura)'); }
// cenário 5 (revisão de 28/11): sentido das regras, resgate, extratos sobrepostos, nota repetida no lote, decisões em conta própria, migração
{ const S5 = {meses: [{mes: '2032-01', saidas: 100, entradas: 100}], faturas: [{mes: '2032-01', valor: 50}], importados: [], aportes: [], posicoes: [{ativo: 'EEEE3', classe: 'Ações', qtd: 10, pm: 10}]};
  const rg5 = {fatura: 'pagamento', contrapartes: [{padrao: 'FULANO', sentido: 'in', tipo: 'entrada'}]};
  const e1 = ext('2032-01-01', '2032-01-31', [mov('2032-01-02','in','Transferência recebida pelo Pix','FULANO',300), mov('2032-01-03','out','Transferência enviada pelo Pix','FULANO',200),
    mov('2032-01-04','in','Resgate','',1000), mov('2032-01-05','out','Pagamento de fatura','',50), mov('2032-01-06','out','Transferência enviada pelo Pix','CONTA PROPRIA BANCO Q',4000,true),
    mov('2032-01-07','in','Transferência recebida pelo Pix','CONTA PROPRIA BANCO Q',9000,true), mov('2032-01-08','in','Transferência recebida pelo Pix','CONTA PROPRIA BANCO Q',100,true)]);
  const e2 = ext('2032-01-20', '2032-02-10', [mov('2032-01-21','out','Transferência enviada pelo Pix','LOJA',999)]);
  const nota = {tipo: 'nota', conferido: true, pregoes: [{data: '2032-01-09', numero: '5', conferido: true, negocios: [{cv: 'C', ativo: 'EEEE3', qtd: 10, valor: 100}]}]};
  let r5 = L.montar([e1, e2, nota, nota], S5, rg5);
  const j5 = r5.json.meses.find(x => x.mes === '2032-01');
  ok(j5.entradas === 300 + 9000, 'regra "entrada" de FULANO não engole o Pix enviado a ele; resgate não é entrada');
  ok(j5.saidas === 200 + 50, 'Pix enviado a FULANO conta como gasto; extrato sobreposto não soma a compra de 999');
  ok(r5.avisos.some(a => /se sobrepõe/.test(a)), 'extrato sobreposto avisado');
  ok(r5.json.posicoes.find(p => p.ativo === 'EEEE3').qtd === 20, 'nota repetida no mesmo lote mexe na carteira uma vez só');
  ok(r5.json.aportes.every(a => a.origem === 'nota') && r5.json.aportes_periodos.length === 1, 'aporte de nota tem origem "nota"; um período por extrato aceito');
  ok(!r5.json.faturas_substituir, 'sem regra "pagamento" explícita no histórico, a migração não roda');
  const idP = r5.revisar.find(x => x.contraparte === 'CONTA PROPRIA BANCO Q' && x.sentido === 'out').id, idR = r5.revisar.find(x => x.contraparte === 'CONTA PROPRIA BANCO Q' && x.sentido === 'in').id;
  r5 = L.montar([e1, nota], S5, rg5, {[idP]: {tipo: 'gasto'}, [idR]: {tipo: 'reembolso'}});
  const k5 = r5.json.meses.find(x => x.mes === '2032-01');
  ok(k5.saidas === 200 + 50 + 4000 - 100, 'conta própria: decisão "gasto" na saída e "reembolso" na entrada são respeitadas'); }
// cenário 6: reembolso que cai fora da conta (regra com fração ou valor fixo por pagamento) abate das saídas e fica anotado no mês
{ const S6 = {meses: [], faturas: [], importados: [], aportes: [], posicoes: []};
  const rg6 = {fatura: 'pagamento', contrapartes: [{padrao: 'TERAPEUTA FICTICIO', sentido: 'out', tipo: 'gasto', reembolso: 1}, {padrao: 'CLINICA FICTICIA', sentido: 'out', tipo: 'gasto', reembolso_fixo: 300}]};
  const e6 = ext('2033-03-01', '2033-03-31', [mov('2033-03-02','out','Transferência enviada pelo Pix','TERAPEUTA FICTICIO',900), mov('2033-03-03','out','Transferência enviada pelo Pix','CLINICA FICTICIA',600),
    mov('2033-03-04','out','Transferência enviada pelo Pix','LOJA',100), mov('2033-03-05','out','Pagamento de fatura','',50)]);
  const j6 = L.montar([e6], S6, rg6).json.meses.find(x => x.mes === '2033-03');
  ok(j6.saidas === 900 + 600 + 100 + 50 - 900 - 300, 'reembolso de 100% e reembolso fixo abatem das saídas');
  ok(j6.reembolso === 1200, 'mês anota quanto de reembolso já foi abatido');
  const j6b = L.montar([e6], S6, {fatura: 'pagamento', contrapartes: []}).json.meses.find(x => x.mes === '2033-03');
  ok(j6b.saidas === 1650 && j6b.reembolso == null, 'sem regra de reembolso nada é abatido'); }
// cenário 7: Pix pequeno para conta própria em corretora, sem regra, vai para revisão; com decisão e classe vira aporte
{ const S7 = {meses: [], faturas: [], importados: [], aportes: [], posicoes: []};
  const e7 = ext('2034-05-01', '2034-05-31', [mov('2034-05-02','out','Transferência enviada pelo Pix','CONTA PROPRIA CORRETORA FICTICIA',500,true),
    mov('2034-05-03','out','Transferência enviada pelo Pix','CONTA PROPRIA BANCO W',500,true), mov('2034-05-04','out','Pagamento de fatura','',50)]);
  let r7 = L.montar([e7], S7, {fatura: 'pagamento', contrapartes: []});
  const x7 = r7.revisar.find(x => x.contraparte === 'CONTA PROPRIA CORRETORA FICTICIA');
  ok(x7 && x7.sugestao === 'investimento' && !r7.revisar.some(x => x.contraparte === 'CONTA PROPRIA BANCO W'), 'conta própria em corretora abaixo do limite pede revisão; banco comum não');
  ok(r7.json.meses[0].saidas === 50 && !r7.json.aportes.length, 'sem decisão não vira gasto nem aporte');
  r7 = L.montar([e7], S7, {fatura: 'pagamento', contrapartes: []}, {[x7.id]: {tipo: 'investimento', classe: 'Stocks', ativo: 'ETF'}});
  ok(r7.json.aportes.some(a => a.valor === 500 && a.classe === 'Stocks') && r7.json.meses[0].saidas === 50, 'decisão com classe vira aporte, fora das saídas');
  r7 = L.montar([e7], S7, {fatura: 'pagamento', contrapartes: [{padrao: 'CONTA PROPRIA CORRETORA FICTICIA', sentido: 'out', tipo: 'movimentacao'}]});
  ok(!r7.revisar.length, 'regra salva dispensa a revisão'); }
// cenário 8: nota anterior à data da carteira com compra e venda: o aviso conta só a compra
{ const S8 = {meses: [], faturas: [], importados: [], aportes: [], posicoes: [], meta: {posicoes_em: '2035-06-30'}};
  const n8 = {tipo: 'nota', conferido: true, pregoes: [{data: '2035-01-10', numero: '77', conferido: true, negocios: [{cv: 'C', ativo: 'FFFF3', qtd: 5, valor: 50}, {cv: 'V', ativo: 'GGGG34', qtd: 2, valor: 20}]}]};
  const r8 = L.montar([n8], S8, {fatura: 'compras', contrapartes: []});
  ok(r8.avisos.some(a => /^1 compra anterior a 30\/06\/2035/.test(a)) && !r8.json.posicoes, 'venda antiga não conta como compra no aviso e não mexe na carteira'); }
console.log(out.join('\n')); console.log(out.filter(x => x.startsWith('FAIL')).length + ' falhas de ' + out.length);
