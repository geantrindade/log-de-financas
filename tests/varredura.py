"""Varredura de vazamento: reprova se algum arquivo que vai para o git tiver dado financeiro em texto aberto.

Uso:  python tests/varredura.py [caminho/do/esboco.html]

Checagens:
1. Só os arquivos esperados estão no repositório (tracked + não ignorados).
2. Nenhum .pdf ou .json versionado; o pdf.js em vendor/ tem o hash esperado.
3. Todo arquivo .enc é um envelope cifrado válido (PBKDF2-SHA256 >= 100 mil iterações, AES-GCM).
4. O estado inicial do index.html é o vazio (estadoVazio), sem dados embutidos.
5. Se houver arquivos de referência locais (o esboço e o regras-iniciais.json, fora do repositório),
   extrai dele os valores e nomes e procura cada um nos arquivos e nas mensagens de commit.
   Os termos são lidos na hora e nunca escritos em lugar nenhum; a saída mostra só arquivo e linha.
"""
import base64
import fnmatch
import hashlib
import json
import os
import re
import subprocess
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PERMITIDOS = ['index.html', 'leitor-pdf.js', 'README.md', '.gitignore', '.gitattributes', '.nojekyll', 'financas.enc', 'cofre.enc',
              'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'tests/*.html', 'tests/*.py', 'tests/*.js']
# pdf.js 4.10.38 (pdfjs-dist/build), sha256 em base64, conferido com o jsDelivr.
VENDOR = {'vendor/pdf.min.mjs': 'J/wqBXoA+SpDNK0G4X29clmRKVTp+392QAvMpf0ZCpw=', 'vendor/pdf.worker.min.mjs': 'G6oYRMicgKWyeXyRbnWrKSVL5G2OnLU8tjZNeq2EvjY='}
ESBOCO_PADRAO = os.path.join(os.path.expanduser('~'), 'Downloads', 'log-de-financas-esboco.html')
REGRAS_PADRAO = os.path.join(os.path.expanduser('~'), 'Downloads', 'regras-iniciais.json')
# Palavras genéricas que aparecem no esboço e também, legitimamente, no código (nomes de classes, rótulos).
GENERICOS = {'ações', 'stocks', 'renda fixa', 'fiis', 'reserva de valor', 'brl', 'usd', 'saida', 'entrada', 'nota',
             'salário', 'assinaturas', 'ipva', 'seguro', 'reserva de emergência', 'provisão', 'ajuste',
             # nomes de cripto do dicionário genérico do leitor de PDF
             'bitcoin', 'ethereum'}


def sh(*args):
    return subprocess.run(args, cwd=RAIZ, capture_output=True, text=True, encoding='utf-8').stdout


def termos_do_esboco(caminho):
    html = open(caminho, encoding='utf-8').read()
    ini = html.find('const S = {')
    fim = html.find('function ymOf', ini)
    if ini < 0 or fim < 0:
        raise SystemExit('Não achei o bloco "const S = {...}" no arquivo de referência.')
    bloco = html[ini:fim]
    extra = re.search(r"Object\.entries\(\{'\d{4}-\d{2}'.*?\}\)", html)
    if extra:
        bloco += extra.group(0)
    termos = set()
    for n in re.findall(r'(?<![\w.])\d+(?:\.\d+)?(?![\w.])', bloco):
        digitos = len(n.replace('.', ''))
        if digitos < 4:
            continue
        if '.' not in n and (1900 <= int(n) <= 2100 or int(n) % 1000 == 0):
            continue
        termos.add(n)
        if '.' not in n and len(n) > 3:
            termos.add(f'{int(n):,}'.replace(',', '.'))   # 12.345, como aparece em pt-BR
    for s in re.findall(r"'([^'\n]{3,})'", bloco):
        if s.lower() in GENERICOS or re.fullmatch(r'#[0-9A-Fa-f]{6}|\d{4}-\d{2}(-\d{2})?|[A-Z]{3}', s):
            continue
        termos.add(s)
    return termos


def termos_das_regras(caminho):
    """Padrões de contraparte, ativos e números distintivos do regras-iniciais.json (fora do repositório)."""
    j = json.load(open(caminho, encoding='utf-8'))
    termos = set()
    for c in (j.get('regras') or {}).get('contrapartes', []):
        if len(str(c.get('padrao', ''))) >= 3:
            termos.add(str(c['padrao']))
    for k, v in ((j.get('regras') or {}).get('renomeados') or {}).items():
        termos.update([k, v])
    def num(v):
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            t = repr(v)
            if len(t.replace('.', '').replace('-', '').lstrip('0')) >= 4 and not (float(v).is_integer() and v % 50 == 0):
                termos.add(t)
    for p in j.get('posicoes', []):
        for k in ('qtd', 'pm', 'valor'):
            num(p.get(k))
    for a in j.get('aportes', []):
        num(a.get('valor'))
    return {t for t in termos if t.lower() not in GENERICOS}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    falhas = []
    arquivos = [f for f in sh('git', 'ls-files', '-co', '--exclude-standard').splitlines() if f]
    for f in arquivos:
        if not any(fnmatch.fnmatch(f, p) for p in PERMITIDOS):
            falhas.append(f'arquivo inesperado no repositório: {f}')
    # PDFs e JSONs (extratos, exportações, regras pessoais) nunca vão para o git, nem forçados com git add -f.
    versionados = set(arquivos) | set(sh('git', 'ls-files', '-c').splitlines())
    for f in sorted(versionados):
        caminho = os.path.join(RAIZ, f)
        cabeca = open(caminho, 'rb').read(5) if os.path.isfile(caminho) else b''
        if f.lower().endswith(('.pdf', '.json')) or cabeca == b'%PDF-':
            falhas.append(f'PDF ou JSON no repositório: {f}')
    for f, h in VENDOR.items():
        caminho = os.path.join(RAIZ, f)
        if not os.path.isfile(caminho) or base64.b64encode(hashlib.sha256(open(caminho, 'rb').read()).digest()).decode() != h:
            falhas.append(f'{f} ausente ou diferente do pdf.js 4.10.38 esperado')
    for f in arquivos:
        if f.endswith('.enc'):
            try:
                e = json.load(open(os.path.join(RAIZ, f), encoding='utf-8'))
                assert set(e) == {'v', 'kdf', 'iter', 'salt', 'iv', 'ct'} and e['kdf'] == 'PBKDF2-SHA256' and e['iter'] >= 100000
            except Exception:
                falhas.append(f'{f} não é um envelope cifrado válido')
    idx = open(os.path.join(RAIZ, 'index.html'), encoding='utf-8').read()
    if 'const S = estadoVazio();' not in idx:
        falhas.append('index.html: o estado inicial não é estadoVazio()')

    ref = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('ESBOCO', ESBOCO_PADRAO)
    regras = os.environ.get('REGRAS', REGRAS_PADRAO)
    if os.path.exists(ref):
        termos = termos_do_esboco(ref)
        if os.path.exists(regras):
            termos |= termos_das_regras(regras)
            print(f'Referência extra: {regras} (termos não exibidos).')
        padroes = [re.compile(r'(?<![\w.,])' + re.escape(t) + r'(?![\w])', re.I) for t in termos]
        textos = [(f, open(os.path.join(RAIZ, f), encoding='utf-8', errors='replace').read()) for f in arquivos if not f.endswith('.enc') and f not in VENDOR]
        textos.append(('(mensagens de commit)', sh('git', 'log', '--all', '--format=%B')))
        for f, t in textos:
            for k, linha in enumerate(t.splitlines(), 1):
                if any(p.search(linha) for p in padroes):
                    falhas.append(f'{f}:{k}: contém um valor ou nome do arquivo de referência')
        print(f'Referência: {len(termos)} termos extraídos de {ref} (não exibidos).')
    else:
        print(f'Aviso: arquivo de referência não encontrado ({ref}); só as checagens estruturais rodaram.')

    if falhas:
        print('REPROVADO')
        print('\n'.join(falhas))
        return 1
    print(f'Aprovado: {len(arquivos)} arquivos verificados.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
