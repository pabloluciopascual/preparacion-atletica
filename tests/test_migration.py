"""Pruebas de migración y vuelta atrás del formato de datos.

Simula una versión futura con SCHEMA_VERSION = 2 y comprueba:
- copia interna automática antes de migrar,
- migración de los registros existentes,
- importación de copias antiguas en la versión nueva,
- que volver al código antiguo no destruye datos y muestra un aviso claro.
Uso: python3 tests/test_migration.py
"""
import shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parents[1]
PORT = 8767
BASE = f'http://localhost:{PORT}/preparacion-atletica/'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('OK   ' if cond else 'FALLO') + ' ' + name + (f' — {detail}' if detail and not cond else ''))

def make_v2(site: Path):
    cfg = site / 'js/config.js'
    cfg.write_text(cfg.read_text().replace('SCHEMA_VERSION = 1', 'SCHEMA_VERSION = 2'))
    sch = site / 'js/schema.js'
    s = sch.read_text()
    s = s.replace("export const DB_UPGRADES = {", "export const DB_UPGRADES = {\n  2(db) { db.createObjectStore('futuro', { keyPath: 'id' }); },")
    s = s.replace("export const DATA_MIGRATIONS = {};", "export const DATA_MIGRATIONS = { 2(d) { d.sets = d.sets.map(x => ({ ...x, campoNuevo: null })); return d; } };")
    sch.write_text(s)

def main():
    root = Path(tempfile.mkdtemp()); site = root / 'preparacion-atletica'
    shutil.copytree(APP_DIR, site, ignore=shutil.ignore_patterns('tests', '.git'))
    v1_cfg, v1_sch = (site / 'js/config.js').read_text(), (site / 'js/schema.js').read_text()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(root)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(('localhost', PORT), 0.2).close(); break
        except OSError: time.sleep(0.1)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context(bypass_csp=True, service_workers='block')
            pg = ctx.new_page()
            def serve(route):
                rel = route.request.url.split('/preparacion-atletica/', 1)[1].split('?')[0].split('#')[0] or 'index.html'
                f = site / rel
                ct = {'js': 'text/javascript', 'css': 'text/css', 'html': 'text/html', 'png': 'image/png'}.get(f.suffix[1:], 'application/octet-stream')
                route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': ct, 'cache-control': 'no-store'})
            ctx.route('**/preparacion-atletica/**', serve)
            pg.goto(BASE); pg.wait_for_selector('.page-header h1')
            v1_export = pg.evaluate("""async () => {
              const db = await import('./js/db.js'); const bk = await import('./js/backup.js');
              for (let i = 0; i < 3; i++) await db.put('sets', { id: 's' + i, sessionId: 'x', exerciseId: 'e', setNumber: i + 1, reps: 5, weight: 40, createdAt: db.nowISO(), updatedAt: db.nowISO() });
              return await bk.buildExport(); }""")

            # --- Actualización a formato 2 ---
            make_v2(site)
            pg.goto('about:blank'); pg.goto(BASE); pg.wait_for_selector('.page-header h1')
            r = pg.evaluate("""async () => {
              const db = await import('./js/db.js');
              const sets = await db.getAll('sets'); const snaps = await db.listSnapshots();
              const ver = (await indexedDB.databases()).find(d => d.name === 'pfa-preparacion-atletica').version;
              return { sets, snaps: snaps.map(s => ({ reason: s.reason, v: s.schemaVersion, n: s.payload.data.sets.length })), ver }; }""")
            check('La base se actualiza al formato 2', r['ver'] == 2)
            check('Registros existentes migrados', len(r['sets']) == 3 and all('campoNuevo' in s for s in r['sets']))
            mig = [s for s in r['snaps'] if 'Antes de actualizar el formato' in s['reason']]
            check('Copia interna automática antes de migrar, con los datos originales', len(mig) == 1 and mig[0]['v'] == 1 and mig[0]['n'] == 3, r['snaps'])

            # Restaurar esa copia interna en la versión nueva (se migra al restaurar)
            pg.goto(BASE + '#/ajustes/internas'); pg.wait_for_selector('.snap')
            pg.locator('.snap', has_text='Antes de actualizar').get_by_text('Restaurar').click()
            pg.click('dialog.sheet .btn.danger'); pg.wait_for_timeout(500)
            sets = pg.evaluate("import('./js/db.js').then(d => d.getAll('sets'))")
            check('La copia previa a la migración se puede restaurar en la versión nueva', len(sets) == 3 and all('campoNuevo' in s for s in sets))

            # Importar una copia exportada con la versión 1
            res = pg.evaluate("""async (exp) => { const bk = await import('./js/backup.js');
              const v = bk.validateImport(JSON.stringify(exp)); return v.ok && v.payload.data.sets.every(s => 'campoNuevo' in s); }""", v1_export)
            check('Una copia del formato 1 se importa y migra en la versión 2', res)

            # --- Vuelta atrás al código antiguo ---
            (site / 'js/config.js').write_text(v1_cfg); (site / 'js/schema.js').write_text(v1_sch)
            pg.goto('about:blank'); pg.goto(BASE); pg.wait_for_selector('.card')
            txt = pg.inner_text('#view')
            check('Código antiguo con datos nuevos: aviso claro, sin bloquear en blanco', 'más nuevo' in txt and 'No se ha modificado nada' in txt, txt[:200])
            intact = pg.evaluate("""() => new Promise(res => { const r = indexedDB.open('pfa-preparacion-atletica');
              r.onsuccess = () => { const db = r.result; const q = db.transaction('sets').objectStore('sets').getAll();
                q.onsuccess = () => { res({ v: db.version, n: q.result.length }); db.close(); }; }; })""")
            check('Código antiguo no modifica ni borra los datos nuevos', intact == {'v': 2, 'n': 3}, intact)

            # --- Una copia del formato 2 se rechaza en la versión 1 sin tocar nada ---
            res = pg.evaluate("""async () => { const bk = await import('./js/backup.js');
              return bk.validateImport(JSON.stringify({ app: 'preparacion-atletica', schemaVersion: 2, data: {} })).ok; }""")
            check('Código antiguo rechaza copias del formato nuevo', res is False)
            b.close()
    finally:
        srv.terminate(); shutil.rmtree(root, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
