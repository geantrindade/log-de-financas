"""Varredura de vazamento: reprova se algum arquivo que vai para o git tiver dado financeiro em texto aberto.

Uso:  python tests/varredura.py [caminho/do/esboco.html]

Checagens:
1. Só os arquivos esperados estão no repositório (tracked + não ignorados).
2. Todo arquivo .enc é um envelope cifrado válido (PBKDF2-SHA256 >= 100 mil iterações, AES-GCM).
3. O estado inicial do index.html é o vazio (estadoVazio), sem dados embutidos.
4. Se houver um arquivo de referência local (o esboço com os dados reais, fora do repositório),
   extrai dele os valores e nomes e procura cada um nos arquivos e nas mensagens de commit.
   Os termos são lidos na hora e nunca escritos em lugar nenhum; a saída mostra só arquivo e linha.
"""
import fnmatch
import json
import os
import re
import subprocess
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PERMITIDOS = ['index.html', 'README.md', '.gitignore', '.nojekyll', 'financas.enc', 'cofre.enc', 'tests/*.html', 'tests/*.py']
ESBOCO_PADRAO = os.path.join(os.path.expanduser('~'), 'Downloads', 'log-de-financas-esboco.html')
# Palavras genéricas que aparecem no esboço e também, legitimamente, no código (nomes de classes, rótulos).
GENERICOS = {'ações', 'stocks', 'renda fixa', 'fiis', 'reserva de valor', 'brl', 'usd', 'saida', 'entrada', 'nota',
             'salário', 'assinaturas', 'ipva', 'seguro', 'reserva de emergência', 'provisão', 'ajuste'}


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


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    falhas = []
    arquivos = [f for f in sh('git', 'ls-files', '-co', '--exclude-standard').splitlines() if f]
    for f in arquivos:
        if not any(fnmatch.fnmatch(f, p) for p in PERMITIDOS):
            falhas.append(f'arquivo inesperado no repositório: {f}')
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
    if os.path.exists(ref):
        termos = termos_do_esboco(ref)
        padroes = [re.compile(r'(?<![\w.,])' + re.escape(t) + r'(?![\w])', re.I) for t in termos]
        textos = [(f, open(os.path.join(RAIZ, f), encoding='utf-8', errors='replace').read()) for f in arquivos if not f.endswith('.enc')]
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
