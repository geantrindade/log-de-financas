# Log de finanças

Painel pessoal de finanças: fluxo mensal, contas fixas, cartão, investimentos, projeções e diagnóstico.
Roda inteiro no navegador, no GitHub Pages. Não tem backend nem etapa de build.
O único código de terceiros é o pdf.js, copiado em `vendor/`, sem CDN.
Segue o mesmo esquema do [log-de-ideias](https://github.com/geantrindade/log-de-ideias).

## Como funciona

- `index.html` é o app (HTML, CSS e JS puro).
- `leitor-pdf.js` lê os PDFs do Nubank e monta uma importação; `vendor/` tem o pdf.js 4.10.38.
- `financas.enc` guarda os dados, cifrados com a sua senha.
- `cofre.enc` guarda um token fine-grained do GitHub, cifrado com a mesma senha.
- Os dois arquivos são criados pelo próprio site. Nunca são escritos à mão.

A cifra usa só WebCrypto. A chave vem de PBKDF2-SHA256 com 600 mil iterações e um salt aleatório de 16 bytes por arquivo.
Os dados são cifrados com AES-GCM 256, com um IV aleatório novo de 12 bytes a cada gravação.
O site recusa arquivos com menos de 100 mil iterações. Formato:

```json
{"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"<base64>","iv":"<base64>","ct":"<base64>"}
```

Ao abrir, o site busca `cofre.enc` no Pages, pede a senha e decifra o token.
Depois lê `financas.enc` pela contents API do GitHub, para nunca pegar uma cópia velha do Pages.

**Não existe salvamento automático.** Cada alteração entra num histórico. Lá dá para voltar a qualquer ponto ou descartar tudo.
**Salvar** grava `financas.enc` com `PUT /repos/{owner}/{repo}/contents/financas.enc`, num commit chamado `Update data`.
A gravação leva o sha atual. Se o arquivo mudou em outro dispositivo, o GitHub recusa e nada é sobrescrito.
Nesse caso, recarregue a página e refaça as alterações. Não importe um export antigo: ele desfaria o que foi salvo no outro dispositivo.
O site pergunta antes de fechar a aba e antes de bloquear se houver alterações não salvas.

**O que você aceita ao usar isto:** os arquivos cifrados são públicos e a senha é a única barreira.
O histórico de commits guarda todas as versões cifradas antigas. Escolha uma frase longa.

## Configuração inicial

1. Ative o GitHub Pages neste repositório (branch `main`, pasta `/`).
2. Crie um token fine-grained em <https://github.com/settings/personal-access-tokens/new>:
   - **Repository access:** "Only select repositories", marcando só este repositório.
   - **Repository permissions:** "Contents" em "Read and write".
   - Nada mais.
   - **Expiration:** anote a data. O GitHub revoga o token quando ele expira e não documenta aviso por e-mail.
3. Abra o endereço do Pages. Como `cofre.enc` ainda não existe, aparece a tela de configuração.
   Cole o token, escolha a senha (mínimo de 8 caracteres; recomendado: 5 palavras ou mais) e confirme.
   O site valida o token e grava `financas.enc` (vazio) e `cofre.enc`.
4. O Pages leva alguns minutos para publicar `cofre.enc`. Até lá, recarregar pode mostrar a configuração de novo.
   O site se recusa a sobrescrever uma configuração existente.

## Primeira carga de dados

O texto aberto nunca passa pelo git:

1. Abra o arquivo antigo (o esboço) no navegador, localmente, e toque em **Exportar**. Sai um `financas-export.json`.
2. No site publicado, toque em **Importar** e escolha esse arquivo. Confira a prévia e toque em **Aplicar**.
3. Toque em **Salvar**. Os dados vão para o repositório já cifrados.
4. Apague o `financas-export.json` do computador.

O `.gitignore` bloqueia qualquer `.json` e `.pdf`, como segunda barreira. A varredura reprova se um deles for versionado mesmo assim.

## Importar (formato v1)

**Importar** aceita um JSON com `"versao": 1` e qualquer subconjunto destas seções:
`meta`, `fases`, `meses`, `faturas`, `contas` (com `"remover": true`), `aportes`, `posicoes`, `classes`,
`proventos`, `cambio` e `patrimonio` (`reserva`, `a_receber`, `bens`, `recebidos`).
Campos opcionais: `meta.beneficios_mensal`, `meta.cortes` (`{"categoria › conta": %}`), `meta.anotacoes` (lista de textos),
`meses[].reembolso` (quanto de reembolso já foi abatido das saídas do mês) e `bens[].depreciacao` (% ao ano, com `data`).
`regras_incluir` acrescenta ou troca regras do leitor (mesmo padrão e sentido) sem reescrever as outras.
O leitor de PDFs usa ainda `importados`, `regras`, `aportes_periodo`, `faturas_substituir` e `meta.posicoes_em`.
O botão "Colar modelo de exemplo" mostra o formato com valores fictícios.

- Nada muda antes de você conferir a prévia e tocar em Aplicar.
- Nada vai para o repositório antes de você salvar.
- Reimportar o mesmo arquivo mostra "Nada muda".
- Um mês, uma fatura ou um provento que já existe é atualizado. Aporte repetido (mesma data, ativo e valor) é ignorado.
- Posição com `qtd: 0` sai da carteira. Valor a receber ou bem com `valor: 0` é removido.

## Leitor de PDFs

Em **Importar**, escolha um ou mais PDFs:
- fatura do cartão Nubank;
- extrato da conta Nubank;
- nota de negociação NuInvest;
- histórico de conversões da Binance ("Convert Order History").

Os PDFs são lidos no navegador e não vão a lugar nenhum. O leitor confere as somas com os totais do PDF.
Ele lista o que precisa de decisão em "A revisar" e monta a importação. Nada muda antes da prévia e do Aplicar.
"Sempre assim" guarda a decisão em `regras`, dentro do `financas.enc`.
Regras pessoais (instituições, contas próprias, tickers renomeados em `regras.renomeados`) ficam só ali, nunca no código.

- A fatura conta no mês das compras, o mês anterior ao do pagamento.
- Aportes vêm das notas de negociação e das conversões de cripto, nunca do Pix para a corretora.
- No período de cada extrato, os aportes do log antigo e os tirados de extratos são substituídos pelos reais. Ficam os digitados à mão, os de histórico, os de notas e conversões e os decididos em "A revisar".
- Uma regra de "sempre assim" vale só para o sentido em que foi criada (dinheiro que entra ou que sai).
- Uma regra pode ter `reembolso` (fração de 0 a 1) ou `reembolso_fixo` (R$ por pagamento): para gasto que é devolvido em outra conta. O valor sai das saídas do mês do pagamento e fica anotado no mês.
- Compras até `meta.posicoes_em` (data em que a carteira foi digitada) viram só aporte, sem somar de novo na carteira.

**Exportar** baixa todos os dados em texto aberto. Guarde fora do repositório e apague depois.

## Regras dos dados

- Saldo do mês = entradas − saídas.
- A fatura do cartão conta no mês das compras.
- Compra de investimento nunca é saída.
- Reserva e investimentos são patrimônio, fora do fluxo.
- Contas anuais viram provisão mensal.
- Bens ficam fora das saídas, do patrimônio investido e das projeções.
- Evento com valor separa o extraordinário do típico. Evento sem valor é só o motivo.
- Reembolsos abatem as saídas do mês do gasto, mesmo quando o dinheiro volta em outro banco.
- Benefícios pagos fora da conta (`meta.beneficios_mensal`) entram na renda e no gasto de reserva, poupança, autonomia, projeções e diagnóstico; os meses mostram só a conta.
- Bem com `depreciacao` vale a compra (ou a última avaliação) menos a taxa ao ano desde `data`. A perda aparece como custo fora da conta, não como saída.

## Onde aportar

1. Se reserva + a receber não chega a 6 vezes o gasto médio de 12 meses (com extraordinários e benefícios), o aporte cobre essa diferença primeiro.
2. O resto vai para as classes abaixo do alvo, na proporção do que falta em R$ em cada uma, arredondado para 50. Nada é vendido.

Os alvos ficam em "Ajustar alvos". O campo "Próximo aporte" só simula a divisão e não altera os dados.

## Projeções

- Simulação mês a mês em valores nominais, depois descontada a inflação (reais de hoje).
- Os valores iniciais vêm dos dados: patrimônio, renda típica e gasto típico de 12 meses, os dois somados aos benefícios.
- Eles se atualizam quando os dados mudam; a premissa que você mexeu à mão fica como está.
- Aumento de renda = inflação + 2% real ao ano. Os 2% são uma suposição, não uma medida.
- Aumento de gasto = inflação + (fatia do aumento de renda que virou gasto no log) × 2% × renda/gasto.
- Inflação padrão: IPCA de 12 meses até out/2026, 4,63% (IBGE).
- Independência: gasto anual ÷ 4%. É uma regra prática baseada em dados dos EUA, não uma garantia.

## Diagnóstico

Tudo é recalculado dos dados das outras abas: nada é texto fixo.
- Indicadores com selo (bom, atenção, alerta): poupança, reserva, gasto × renda, tendência do gasto, aporte, carteira × alvos e autonomia.
- Últimos 12 meses contra os 12 anteriores. O aporte só é comparado se houver aportes registrados em pelo menos 6 dos 12 meses anteriores.
- Conselhos gerados pelos indicadores; o que não aparece no extrato (benefícios, reembolsos, depreciação).
- Plano de cortes: % por conta fixa, salvo em `meta.cortes`.
- Próximo ano e longo prazo: sem mudar nada, se a alta dos últimos 6 meses continuar e com o plano de cortes. Rendimento, inflação, aumentos e horizonte vêm de Projeções.

## Teste local

Para usar o site na sua máquina, com os seus dados e sem risco de gravar por engano:

1. `git pull` na pasta do repositório, para trazer o `cofre.enc`.
2. `python -m http.server 8000` na mesma pasta.
3. Abra <http://localhost:8000> e entre com a senha. Os dados vêm do `financas.enc` do GitHub.
4. Importe PDFs ou JSON à vontade. Fechar a aba sem salvar descarta tudo.


Aberto em `localhost` ou `127.0.0.1`, o site mostra "Teste local" e desabilita o Salvar.
Gravar exige "Salvar mesmo assim" e uma confirmação, a cada vez, com o aviso de que isto grava no repositório de verdade.
A mesma confirmação vale para a configuração inicial, a troca de token e a troca de senha.

## Trocar token, trocar senha, bloquear

- ⚙ → **Trocar token**: quando o token expira, os dados continuam visíveis e um aviso oferece a troca.
- ⚙ → **Trocar senha**: recifra os dois arquivos com salts novos. Commits antigos continuam decifráveis com a senha antiga.
- **Lembrar neste dispositivo** guarda as chaves derivadas como `CryptoKey` não extraível no IndexedDB, nunca a senha. **Bloquear** apaga essas chaves.

## Testes

`tests/mock.test.js` roda 40 checagens do leitor (`montar`) com documentos fictícios. Roda com `node tests/mock.test.js` ou, sem Node, por `tests/mock.html`.

`tests/testes.html` roda 60 checagens sobre o `index.html`. Usa um GitHub falso em memória e dados fictícios gerados no próprio teste.
Cobre:
- cifra: ida e volta, senha errada, adulteração, iterações abaixo do mínimo e IV novo;
- configuração inicial;
- importar, reimportar e JSON inválido;
- todas as abas sem NaN, undefined ou null;
- filtros de período, fases, edição e criação de mês, contas e cartão;
- aportes, a divisão do próximo aporte, alvos, câmbio e recebimento;
- extremos da projeção;
- desfazer, histórico, salvar, conflito, descartar e bloquear;
- reabrir com senha, token expirado, troca de senha e "lembrar";
- leitor: pdf.js de `vendor/` lendo um PDF gerado no teste, `aportes_periodo`, `faturas_substituir` e aporte manual;
- trava de teste local;
- largura de celular (390 px) e ausência de erros de JS.

```
python tests/rodar.py
```

`rodar.py` roda as duas páginas. Usa só a biblioteca padrão do Python e o Chrome ou o Edge instalado, sem janela.
Também dá para abrir `tests/testes.html` por um servidor local e ver o resultado na página.

## Varredura antes de cada commit

`tests/varredura.py` reprova se:
- algum arquivo fora da lista esperada for para o repositório;
- algum `.pdf` ou `.json` estiver versionado, mesmo com `git add -f`;
- o pdf.js em `vendor/` não tiver o hash da versão 4.10.38;
- algum `.enc` não for um envelope cifrado válido;
- o estado inicial do `index.html` não for o vazio;
- algum valor ou nome do arquivo de referência local aparecer em arquivos ou mensagens de commit.

O arquivo de referência é o esboço com os dados reais, que fica fora do repositório.
O padrão é `~/Downloads/log-de-financas-esboco.html`; outro caminho vai como argumento ou na variável `ESBOCO`.
Os termos são lidos na hora e nunca impressos nem gravados.

```
python tests/varredura.py
```

Para rodar sozinha a cada commit, crie `.git/hooks/pre-commit` com `python tests/varredura.py`.
