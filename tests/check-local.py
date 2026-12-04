"""Run the HTTP checks on a fresh local database, not the demo's data."""
import os, re, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path

root = Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory(prefix='.verify-', dir=root) as data:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    env = dict(os.environ, FOODLE_DATA=data, PORT=port,
               BASE=f'http://127.0.0.1:{port}', DATABASE_URL='', FOODLE_GUIDED='',
               DEBUG_SQL='', SUPABASE_URL='', SUPABASE_PUBLISHABLE_KEY='', FOODLE_TEST_CATALOG='1')
    seed = subprocess.check_output(['node', 'db/seed.mjs'], cwd=root, env=env, text=True, timeout=90)
    env['TABLE_TOKEN'] = re.search(r'^\s*T01\s+(\S+)', seed, re.M)[1]
    server = subprocess.Popen(['node', 'server.js'], cwd=root, env=env)
    try:
        for _ in range(60):
            if server.poll() is not None:
                raise RuntimeError('Test server exited before it was ready')
            try:
                with urllib.request.urlopen(env['BASE'] + '/health', timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(.25)
        else:
            raise RuntimeError('Test server did not become ready')
        subprocess.run(['node', 'tests/e2e.test.mjs'], cwd=root, env=env, check=True, timeout=90)
        subprocess.run(['node', 'tests/catalog-crud.mjs'], cwd=root, env=env, check=True, timeout=45)
        subprocess.run(['node', 'tests/staff-tools.mjs'], cwd=root, env=env, check=True, timeout=45)
        subprocess.run(['node', 'tests/review-probes.mjs'], cwd=root, env=env, check=True, timeout=45)
    finally:
        server.terminate()
        server.wait(timeout=10)
