"""Roda tests/mock.html e tests/testes.html num Chrome ou Edge sem janela e mostra o resultado.

Uso:  python tests/rodar.py
Só usa a biblioteca padrão do Python. O navegador é procurado nos caminhos comuns;
para usar outro, defina a variável NAVEGADOR com o caminho do executável.
"""
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CANDIDATOS = [
    os.environ.get('NAVEGADOR', ''),
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    shutil.which('google-chrome') or '', shutil.which('chromium') or '', shutil.which('chromium-browser') or '',
]
resultado = {}
pronto = threading.Event()


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=RAIZ, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_POST(self):
        n = int(self.headers.get('Content-Length', 0))
        resultado.update(json.loads(self.rfile.read(n).decode('utf-8')))
        self.send_response(200)
        self.end_headers()
        pronto.set()


def main():
    nav = next((c for c in CANDIDATOS if c and os.path.exists(c)), None)
    if not nav:
        print('Nenhum Chrome/Edge encontrado. Defina NAVEGADOR com o caminho do executável.')
        return 2
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    sys.stdout.reconfigure(encoding='utf-8')
    total_ok = total_falhas = 0
    for pagina in ['mock.html', 'testes.html']:
        resultado.clear()
        pronto.clear()
        url = f'http://127.0.0.1:{srv.server_address[1]}/tests/{pagina}'
        perfil = tempfile.mkdtemp(prefix='testes-financas-')
        proc = subprocess.Popen([nav, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                 '--disable-extensions', f'--user-data-dir={perfil}', '--window-size=1400,1000', url],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            if not pronto.wait(timeout=600):
                resultado.update({'lines': [f'FAIL  {pagina}: tempo esgotado, a página não respondeu'], 'passed': 0, 'failed': 1})
        finally:
            if os.name == 'nt':
                subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            else:
                proc.kill()
            shutil.rmtree(perfil, ignore_errors=True)
        print(f'== {pagina}')
        print('\n'.join(resultado.get('lines', [])))
        print(f"{resultado.get('passed', 0)} ok, {resultado.get('failed', 0)} falhas\n")
        total_ok += resultado.get('passed', 0)
        total_falhas += resultado.get('failed', 1)
    srv.shutdown()
    print(f'Total: {total_ok} ok, {total_falhas} falhas')
    return 0 if total_falhas == 0 else 1

if __name__ == '__main__':
    sys.exit(main())
