"""Pruebas de aceptación del paso 1 (Chromium headless con Playwright).

Uso:  python3 tests/test_app.py
Sirve la app en http://localhost:8765/preparacion-atletica/ (misma estructura
que GitHub Pages) junto a una app vecina simulada en /vecina/ en el mismo origen.
"""
import json, re, shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

APP_DIR = Path(__file__).resolve().parents[1]
PORT = 8765
BASE = f'http://localhost:{PORT}/preparacion-atletica/'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('OK   ' if cond else 'FALLO') + ' ' + name + (f' — {detail}' if detail and not cond else ''))

def build_site(root: Path):
    dst = root / 'preparacion-atletica'
    shutil.copytree(APP_DIR, dst, ignore=shutil.ignore_patterns('tests', '.git', '*.md'))
    # App vecina en el mismo origen con un service worker "agresivo" que borra TODAS las cachés ajenas.
    v = root / 'vecina'; v.mkdir()
    (v / 'index.html').write_text('<!doctype html><title>vecina</title><script>'
        'navigator.serviceWorker.register("./sw.js");'
        'indexedDB.open("camino",1).onupgradeneeded=e=>e.target.result.createObjectStore("x");'
        'localStorage.setItem("camino","1");'
        '</script>')
    (v / 'sw.js').write_text("self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open('camino-v1'))});"
        "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!=='camino-v1').map(k=>caches.delete(k))))));")
    return dst

def wait_port():
    for _ in range(50):
        try: socket.create_connection(('localhost', PORT), 0.2).close(); return
        except OSError: time.sleep(0.1)

def seed(page, n_sessions=2, sets_per=3):
    return page.evaluate("""async ([ns, sp]) => {
      const db = await import('./js/db.js');
      for (let i = 0; i < ns; i++) {
        const sid = db.newId();
        await db.put('sessions', { id: sid, date: '2026-12-0' + (i+1), status: 'complete', createdAt: db.nowISO(), updatedAt: db.nowISO() });
        for (let j = 0; j < sp; j++) await db.put('sets', { id: db.newId(), sessionId: sid, exerciseId: 'ex-trap-bar', setNumber: j+1, weight: 60, loadType: 'total', reps: 5, rir: null, createdAt: db.nowISO(), updatedAt: db.nowISO() });
      }
      return true; }""", [n_sessions, sets_per])

def counts(page):
    return page.evaluate("""async () => { const db = await import('./js/db.js'); return db.countData(await db.readAllData()); }""")

def ready(page):
    page.wait_for_selector('.page-header h1')
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=10000)

def main():
    root = Path(tempfile.mkdtemp())
    site = build_site(root)
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(root)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    wait_port()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()

            # ---------- Con la política de seguridad (CSP) activa ----------
            c0 = b.new_context(); p0 = c0.new_page(); msgs = []
            p0.on('console', lambda m: msgs.append(m.text) if m.type == 'error' else None)
            p0.on('pageerror', lambda e: msgs.append(str(e)))
            p0.goto(BASE); p0.wait_for_selector('.page-header h1'); p0.goto(BASE + '#/ajustes'); p0.wait_for_selector('#acerca')
            check('Funciona con la CSP estricta y sin errores', not msgs, msgs)
            c0.close()

            # ---------- Instancia 1 ----------
            ctx = b.new_context(bypass_csp=True, accept_downloads=True, viewport={'width': 375, 'height': 812})
            external = []
            ctx.on('request', lambda r: external.append(r.url) if not r.url.startswith(f'http://localhost:{PORT}/') and not r.url.startswith(('blob:', 'data:')) else None)
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(BASE); page.reload(); ready(page)

            check('Inicio muestra el plan en pausa', page.locator('.pill').first.inner_text() == 'En pausa')
            scope = page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.scope)")
            check('Ámbito del service worker limitado a la carpeta de la app', scope == BASE, scope)

            sw_v = re.search(r"VERSION = '([^']+)'", (APP_DIR / 'sw.js').read_text()).group(1)
            cf_v = re.search(r"APP_VERSION = '([^']+)'", (APP_DIR / 'js/config.js').read_text()).group(1)
            check('Versión coincide en sw.js y config.js', sw_v == cf_v, f'{sw_v} vs {cf_v}')

            # Persistencia tras cerrar pestaña
            seed(page)
            page.close(); page = ctx.new_page(); page.goto(BASE); ready(page)
            c = counts(page)
            check('Datos conservados tras cerrar y reabrir', c['sessions'] == 2 and c['sets'] == 6, c)

            # Plan: activar y comprobar que persiste
            page.goto(BASE + '#/ajustes/plan'); page.click('#btn-plan')
            page.click('dialog.sheet .btn.primary')
            page.wait_for_selector('#plan .pill.ok')
            page.reload(); page.goto(BASE + '#/inicio'); page.wait_for_selector('.page-header h1')
            check('Activación manual del plan persiste', page.locator('.pill').first.inner_text() == 'Activo')

            # Sin conexión
            ctx.set_offline(True)
            page.reload(); page.wait_for_selector('.page-header h1')
            c_off = counts(page)
            check('La app carga y lee datos sin conexión', c_off['sets'] == 6)
            seed(page, 1, 2)
            page.reload(); page.wait_for_selector('.page-header h1')
            check('Se puede guardar sin conexión', counts(page)['sets'] == 8)
            ctx.set_offline(False)

            # Exportación por la interfaz
            page.goto(BASE + '#/ajustes/copias'); page.wait_for_selector('#btn-export')
            page.click('#btn-export'); page.wait_for_selector('#btn-download')
            with page.expect_download() as dl:
                page.click('#btn-download')
            path = root / 'copia.json'; dl.value.save_as(path)
            exp = json.loads(path.read_text())
            check('Copia con identificador, versión y fecha', exp['app'] == 'preparacion-atletica' and exp['schemaVersion'] == 1 and 'exportedAt' in exp)
            check('Copia contiene todos los registros', len(exp['data']['sets']) == 8 and len(exp['data']['sessions']) == 3)
            check('Se registra la fecha de la última copia', page.evaluate("import('./js/db.js').then(d => d.getMeta('lastExportAt'))") is not None)

            # Convivencia con app vecina del mismo origen
            page2 = ctx.new_page(); page2.goto(f'http://localhost:{PORT}/vecina/'); page2.wait_for_timeout(1500)
            page2.close()
            keys = page.evaluate("caches.keys()")
            check('La app no borra cachés de la app vecina', 'camino-v1' in keys, keys)
            dbs = page.evaluate("indexedDB.databases().then(l => l.map(d => d.name))")
            check('Bases de datos separadas por nombre', 'camino' in dbs and 'pfa-preparacion-atletica' in dbs, dbs)
            pfa_lost = not any(k.startswith('pfa-') for k in keys)
            # Aunque la vecina borre nuestras cachés, los datos siguen intactos.
            check('Datos intactos aunque la vecina borre cachés', counts(page)['sets'] == 8, f'caché pfa borrada por la vecina: {pfa_lost}')
            print(f'     (la vecina agresiva borró la caché de la app: {pfa_lost})')
            page.reload(); page.wait_for_selector('.page-header h1'); page.wait_for_timeout(500)
            ctx.set_offline(True); page.reload(); page.wait_for_selector('.page-header h1', timeout=5000)
            check('Tras una carga con conexión, vuelve a funcionar offline (autorreparación)', counts(page)['sets'] == 8)
            ctx.set_offline(False)

            # Borrar todo con confirmación
            page.goto(BASE + '#/ajustes/borrar'); page.wait_for_selector('#btn-wipe')
            page.click('#btn-wipe'); page.wait_for_selector('#btn-wipe-confirm')
            page.click('#btn-wipe-confirm'); page.wait_for_timeout(300)
            check('Sin escribir BORRAR no se borra nada', counts(page)['sets'] == 8 and page.locator('#wipe-confirm').count() == 1)
            page.fill('#wipe-confirm', 'borrar'); page.click('#btn-wipe-confirm'); page.wait_for_timeout(500)
            c = counts(page)
            check('Borrado completo tras confirmar', sum(c.values()) == 0, c)
            snaps = page.evaluate("import('./js/db.js').then(d => d.listSnapshots()).then(l => l.map(s => s.reason))")
            check('Copia interna automática antes de borrar', 'Antes de borrar todos los datos' in snaps, snaps)
            check('El borrado no afecta a la app vecina', 'camino' in page.evaluate("indexedDB.databases().then(l => l.map(d => d.name))")
                  and page.evaluate("localStorage.getItem('camino')") == '1')

            # Restaurar copia interna
            page.goto(BASE + '#/ajustes/internas'); page.wait_for_selector('.snap')
            page.locator('.snap').first.get_by_text('Restaurar').click()
            page.click('dialog.sheet .btn.danger'); page.wait_for_timeout(500)
            check('Restaurar copia interna recupera los datos', counts(page)['sets'] == 8)

            check('Sin errores de JavaScript (instancia 1)', not errors, errors)
            ctx.close()

            # ---------- Instancia 2 (limpia) ----------
            ctx2 = b.new_context(bypass_csp=True, viewport={'width': 375, 'height': 812})
            ctx2.on('request', lambda r: external.append(r.url) if not r.url.startswith(f'http://localhost:{PORT}/') and not r.url.startswith(('blob:', 'data:')) else None)
            pg = ctx2.new_page(); errors2 = []; pg.on('pageerror', lambda e: errors2.append(str(e)))
            pg.goto(BASE + '#/ajustes/copias'); pg.wait_for_selector('#btn-import')
            check('Instancia limpia vacía', sum(counts(pg).values()) == 0)

            def import_file(fp, action):
                pg.set_input_files('#import-input', str(fp))
                pg.wait_for_selector('dialog.sheet')
                if action: pg.click(action)
                pg.wait_for_timeout(500)

            # JSON inválido
            bad = root / 'mala.json'; bad.write_text('{"app": "preparacion-atletica", "schemaVersion": 1, "data": {"sets": [{"sinId": 1}]}')
            import_file(bad, None)
            check('JSON inválido: se rechaza con mensaje', 'No se puede importar' in pg.locator('dialog.sheet').inner_text())
            pg.click('dialog.sheet .btn.primary')

            # Importar copia (restaurar, instancia vacía) y comparar
            import_file(path, '#btn-import-replace')
            c2 = counts(pg)
            check('Importación en instancia limpia: mismos totales', c2 == exp['counts'], f'{c2} vs {exp["counts"]}')
            same = pg.evaluate("""async (orig) => { const db = await import('./js/db.js'); const cur = await db.readAllData();
                return Object.keys(orig).every(s => db.stableStringify([...cur[s]].sort((a,b)=>(a.id||a.key).localeCompare(b.id||b.key))) === db.stableStringify([...orig[s]].sort((a,b)=>(a.id||a.key).localeCompare(b.id||b.key)))); }""", exp['data'])
            check('Importación: registros idénticos al original', same)
            pg.goto(BASE + '#/inicio'); pg.wait_for_selector('.pill')
            check('Estado del plan restaurado desde la copia', pg.locator('.pill').first.inner_text() == 'Activo')

            # Importación repetida (fusionar) no duplica
            pg.goto(BASE + '#/ajustes/copias'); pg.wait_for_selector('#btn-import')
            import_file(path, '#btn-import-merge')
            check('Importación repetida no duplica', counts(pg) == exp['counts'], counts(pg))

            # JSON inválido no borra el historial existente
            import_file(bad, None); pg.click('dialog.sheet .btn.primary')
            check('JSON inválido no borra el historial', counts(pg) == exp['counts'])
            newer = root / 'futura.json'; newer.write_text(json.dumps({**exp, 'schemaVersion': 99}))
            import_file(newer, None)
            check('Copia de versión futura se rechaza', 'versión más nueva' in pg.locator('dialog.sheet').inner_text())
            pg.click('dialog.sheet .btn.primary')

            # Fusión añade solo lo nuevo
            extra = json.loads(path.read_text()); extra['data']['sets'].append({**extra['data']['sets'][0], 'id': 'nuevo-1'})
            ef = root / 'extra.json'; ef.write_text(json.dumps(extra))
            import_file(ef, '#btn-import-merge')
            check('Fusionar añade solo registros nuevos', counts(pg)['sets'] == 9)

            check('Sin errores de JavaScript (instancia 2)', not errors2, errors2)
            check('Ninguna petición a servidores externos', not external, external[:5])
            ctx2.close()

            # ---------- Actualización de versión ----------
            ctx3 = b.new_context(bypass_csp=True); pu = ctx3.new_page()
            pu.goto(BASE); pu.reload(); ready(pu); seed(pu, 1, 4)
            sw = site / 'sw.js'; sw.write_text(re.sub(r"VERSION = '[^']+'", "VERSION = '0.1.1-test'", sw.read_text(), count=1))
            pu.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
            pu.wait_for_selector('#update-banner', timeout=10000)
            check('Aviso de versión nueva sin activarse solo', counts(pu)['sets'] == 4)
            with pu.expect_navigation():
                pu.click('#update-banner .btn')
            pu.wait_for_selector('.page-header h1')
            keys = pu.evaluate("caches.keys()")
            check('Tras actualizar: datos intactos', counts(pu)['sets'] == 4)
            check('Tras actualizar: solo la caché nueva de la app', [k for k in keys if k.startswith('pfa-')] == ['pfa-shell-0.1.1-test'], keys)
            ctx3.close()
            b.close()
    finally:
        srv.terminate()
        shutil.rmtree(root, ignore_errors=True)

    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
