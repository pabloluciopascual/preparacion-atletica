"""Pruebas del paso 2: importación de rutinas y registro de sesiones.

Uso: python3 tests/test_sessions.py   (usa docs/ejemplo-plantillas.json)
"""
import json, shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parents[1]
EXAMPLE = APP_DIR / 'docs' / 'ejemplo-plantillas.json'
PORT = 8772
BASE = f'http://localhost:{PORT}/preparacion-atletica/'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('OK   ' if cond else 'FALLO') + ' ' + name + (f' — {detail}' if detail and not cond else ''))

def q(pg, js, arg=None):
    return pg.evaluate("async (arg) => { const db = await import('./js/db.js'); const se = await import('./js/session.js'); " + js + " }", arg)

def main():
    root = Path(tempfile.mkdtemp())
    shutil.copytree(APP_DIR, root / 'preparacion-atletica', ignore=shutil.ignore_patterns('tests', '.git'))
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(root)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(('localhost', PORT), 0.2).close(); break
        except OSError: time.sleep(0.1)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context(bypass_csp=True, service_workers='block', viewport={'width': 375, 'height': 812})
            external = []
            ctx.on('request', lambda r: external.append(r.url) if not r.url.startswith(f'http://localhost:{PORT}/') else None)
            pg = ctx.new_page(); errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))

            def dismiss():
                pg.locator('dialog.sheet .btn.primary').last.click(); pg.wait_for_timeout(150)

            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('#btn-import-tpl')
            check('Plan en pausa: aviso discreto y se puede entrenar igualmente', 'pausa' in pg.inner_text('#view'))

            # --- Archivo de rutinas inválido ---
            bad = root / 'mala.json'
            bad.write_text(json.dumps({'format': 'preparacion-atletica.templates', 'formatVersion': 1,
                'exercises': [{'id': 'X mal', 'name': 'x', 'fields': ['peso']}],
                'templates': [{'id': 't', 'name': 'T', 'blocks': [{'items': [{'exercise': 'no-existe'}]}]}]}))
            pg.set_input_files('#tpl-input', str(bad)); pg.wait_for_selector('dialog.sheet')
            txt = pg.inner_text('dialog.sheet')
            check('Archivo inválido: lista todos los errores', 'no está en el archivo' in txt and 'campos desconocidos' in txt and 'id' in txt, txt[:300])
            dismiss()
            check('Archivo inválido: no se guarda nada', q(pg, "return (await db.getAll('exercises')).length + (await db.getAll('templates')).length;") == 0)

            backup_like = root / 'copia.json'; backup_like.write_text(json.dumps({'app': 'preparacion-atletica', 'schemaVersion': 1, 'data': {}}))
            pg.set_input_files('#tpl-input', str(backup_like)); pg.wait_for_selector('dialog.sheet')
            check('Copia de seguridad en el importador de rutinas: aviso claro', 'copia de seguridad' in pg.inner_text('dialog.sheet'))
            dismiss()

            future = root / 'futura.json'; d = json.loads(EXAMPLE.read_text()); d['formatVersion'] = 9; future.write_text(json.dumps(d))
            pg.set_input_files('#tpl-input', str(future)); pg.wait_for_selector('dialog.sheet')
            check('Formato de rutinas más nuevo: se rechaza', 'más nueva' in pg.inner_text('dialog.sheet'))
            dismiss()

            # --- Importar el ejemplo ---
            pg.set_input_files('#tpl-input', str(EXAMPLE)); pg.wait_for_selector('#btn-tpl-confirm')
            prev_txt = pg.inner_text('dialog.sheet')
            check('Vista previa antes de importar', 'nueva' in prev_txt and '9 nuevos' in prev_txt, prev_txt[:200])
            pg.click('#btn-tpl-confirm'); pg.wait_for_selector('.tpl-card')
            c = q(pg, "return { ex: (await db.getAll('exercises')).length, t: (await db.getAll('templates')).length, v: (await db.getAll('templateVersions')).length, snaps: (await db.listSnapshots()).map(s => s.reason) };")
            check('Importación: 9 ejercicios, 1 plantilla, 1 versión', c['ex'] == 9 and c['t'] == 1 and c['v'] == 1, c)
            check('Copia interna antes de importar rutinas', 'Antes de importar rutinas' in c['snaps'])
            pg.set_input_files('#tpl-input', str(EXAMPLE)); pg.wait_for_selector('dialog.sheet')
            check('Reimportar lo mismo: nada que importar', 'Nada que importar' in pg.inner_text('dialog.sheet'))
            dismiss()

            # --- Empezar sesión ---
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            sid = pg.evaluate("location.hash.split('/')[2]")
            check('Sesión creada en curso', q(pg, "return (await se.activeSession())?.id;") == sid)

            def focus(name):
                pg.locator('.item-head', has_text=name).click(); pg.wait_for_selector('.card.item.focused .current'); pg.wait_for_timeout(100)

            def type_value(idx, value):
                pg.locator('.current .step-val').nth(idx).click(); pg.wait_for_selector('dialog.sheet input')
                pg.fill('dialog.sheet input', str(value)); pg.click('dialog.sheet .btn.primary'); pg.wait_for_timeout(120)

            def confirm():
                pg.click('#btn-confirm'); pg.wait_for_timeout(250)

            # Calentamiento: tiempo y «marcar como hecho»
            confirm()
            confirm()
            sets = q(pg, "return await se.setsOf(arg);", sid)
            check('Campo de tiempo guardado en segundos', any(s['values'].get('time') == 300 for s in sets), sets[:1])
            check('Ejercicio sin campos se marca como hecho', any(s['exerciseId'] == 'hip-mobility' for s in sets))

            # Fuerza: escribir carga y confirmar
            focus('Sentadilla trasera')
            type_value(0, '100')
            confirm()
            check('Tras confirmar, la siguiente serie queda preparada', 'Serie 2' in pg.inner_text('.current') and 'Igual que la serie 1' in pg.inner_text('.current'))
            check('La siguiente serie hereda la carga', '100' in pg.inner_text('.current .step-val'))

            # Persistencia y reanudación
            pg.reload(); pg.goto(BASE + '#/inicio'); pg.wait_for_selector('#btn-resume')
            check('Inicio ofrece continuar la sesión tras cerrar', True)
            pg.click('#btn-resume'); pg.wait_for_selector('.current')
            focus('Sentadilla trasera')
            check('Reanudación: la serie 1 sigue registrada', pg.locator('.card.item.focused .set-row.done').count() == 1)

            # Corregir y desconfirmar
            pg.locator('.card.item.focused .set-row.done').first.click(); pg.wait_for_selector('#btn-save-set')
            pg.locator('dialog.sheet .step-btn').nth(3).click()
            pg.click('#btn-save-set'); pg.wait_for_timeout(250)
            reps = q(pg, "return (await se.setsOf(arg)).filter(s => s.exerciseId === 'back-squat').map(s => s.values.reps);", sid)
            check('Corregir una serie ya registrada', reps == [6], reps)
            pg.locator('.card.item.focused .set-row.done').first.click(); pg.wait_for_selector('#btn-unconfirm')
            pg.click('#btn-unconfirm'); pg.wait_for_timeout(250)
            check('Desconfirmar una serie', q(pg, "return (await se.setsOf(arg)).filter(s => s.exerciseId === 'back-squat').length;", sid) == 0)
            confirm(); confirm()

            # RIR opcional
            pg.locator('.current .link-btn').first.click(); pg.wait_for_timeout(100)
            pg.locator('.current .chip', has_text='2').click(); confirm()
            rirs = q(pg, "return (await se.setsOf(arg)).filter(s => s.exerciseId === 'back-squat').map(s => s.rir);", sid)
            check('RIR opcional: solo se guarda si se indica', rirs == [None, None, 2], rirs)

            # Lastre/asistencia: 0 es un valor real, no «sin dato»
            focus('Dominada supina'); confirm()
            v = q(pg, "return (await se.setsOf(arg)).find(s => s.exerciseId === 'chin-up').values;", sid)
            check('Cero no equivale a dato desconocido', v.get('load') == 0 and v.get('reps') == 5, v)

            # Unilateral: lados distintos
            focus('Zancada caminando')
            pg.get_by_text('Lados distintos').click(); pg.wait_for_timeout(100)
            type_value(0, '20'); type_value(1, '8'); type_value(2, '18'); type_value(3, '7')
            confirm()
            uni = q(pg, "return (await se.setsOf(arg)).filter(s => s.exerciseId === 'walking-lunge').map(s => [s.side, s.values.load, s.values.reps]);", sid)
            check('Unilateral con lados distintos: dos registros', sorted(uni) == [['L', 20, 8], ['R', 18, 7]], uni)
            pg.get_by_text('Lados iguales').click(); pg.wait_for_timeout(100); confirm()
            uni2 = q(pg, "return (await se.setsOf(arg)).filter(s => s.exerciseId === 'walking-lunge' && s.setNumber === 2).map(s => s.side);", sid)
            check('Unilateral con lados iguales: un registro «cada lado»', uni2 == ['both'], uni2)

            # Kettlebell: el + salta a la siguiente pesa
            focus('Goblet squat')
            pg.locator('.current .step-btn').nth(1).click(); pg.wait_for_timeout(80)
            pg.locator('.current .step-btn').nth(1).click(); pg.wait_for_timeout(80)
            kb = pg.inner_text('.current .step-val >> nth=0')
            pg.locator('.current .step-btn').nth(0).click(); pg.wait_for_timeout(80)
            kb2 = pg.inner_text('.current .step-val >> nth=0')
            check('Incrementos por material (kettlebell 8 → 12 → 8)', '12' in kb and '8' in kb2, f'{kb} / {kb2}')

            # Añadir serie extra
            focus('Salto horizontal')
            before = pg.locator('.card.item.focused .set-row, .card.item.focused .current').count()
            pg.locator('.card.item.focused .add-set').click(); pg.wait_for_timeout(200)
            after = pg.locator('.card.item.focused .set-row, .card.item.focused .current').count()
            check('Añadir una serie extra', after == before + 1, f'{before} → {after}')

            # Terminar
            pg.click('#btn-finish'); pg.wait_for_selector('#btn-finish-confirm')
            pg.click('#finish-rpe .chip[data-v="6"]')
            check('Escala de RPE con descripción del nivel', 'Entre duro y muy duro' in pg.inner_text('#finish-rpe-desc'))
            pg.click('#btn-finish-confirm'); pg.wait_for_selector('.page-header h1'); pg.wait_for_timeout(200)
            sess = q(pg, "return await db.get('sessions', arg);", sid)
            check('Sesión terminada con RPE', sess['status'] == 'complete' and sess['rpe'] == 6, (sess['status'], sess['rpe']))
            check('Inicio muestra la última sesión', 'Última sesión' in pg.inner_text('#view'))

            # --- Versión 2 de la plantilla: historial intacto ---
            d = json.loads(EXAMPLE.read_text())
            d['templates'][0]['blocks'][1]['items'][0]['sets'] = 4
            v2 = root / 'v2.json'; v2.write_text(json.dumps(d))
            pg.goto(BASE + '#/ajustes/rutinas'); pg.wait_for_selector('#btn-import-tpl-settings')
            pg.set_input_files('#tpl-input', str(v2)); pg.wait_for_selector('#btn-tpl-confirm')
            check('Vista previa: versión 2 y conserva la anterior', 'versión 2' in pg.inner_text('dialog.sheet') and 'se conservan' in pg.inner_text('dialog.sheet'))
            pg.click('#btn-tpl-confirm'); pg.wait_for_timeout(400)
            info = q(pg, "const t = await db.get('templates', 'ejemplo-full-body'); const vs = await db.getAll('templateVersions'); const s = await db.get('sessions', arg); return { cur: t.currentVersion, nv: vs.length, oldSets: s.plan.blocks[1].items[0].sets, oldVer: s.templateVersion };", sid)
            check('Versión 2 guardada sin borrar la 1', info['cur'] == 2 and info['nv'] == 2, info)
            check('La sesión anterior conserva lo que se planificó', info['oldSets'] == 3 and info['oldVer'] == 1, info)

            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('.tpl-card')
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            focus('Sentadilla trasera')
            card = pg.inner_text('.card.item.focused')
            check('Nueva sesión con la versión 2 (4 series)', '0/4 series' in card, card[:120])
            check('Referencia de la última vez, distinta de lo previsto', 'Última vez' in card and 'Previsto hoy' in card and '100' in card, card[:300])
            check('Serie 1 rellenada con lo hecho la última vez', '100' in pg.inner_text('.current .step-val'))

            # --- Contexto de las referencias: el remo del calentamiento no es el de los intervalos ---
            warm = pg.locator('.card.item', has_text='Remo ergómetro').nth(0)
            warm.locator('.item-head').click(); pg.wait_for_timeout(150)
            check('Mismo hueco: referencia del calentamiento anterior', 'Última vez' in pg.locator('.card.item.focused').inner_text())
            pg.locator('.card.item', has_text='Remo ergómetro').nth(1).locator('.item-head').click(); pg.wait_for_timeout(150)
            t_int = pg.locator('.card.item.focused').inner_text()
            check('Intervalos: no usa los valores del calentamiento', 'Sin referencias anteriores en este contexto' in t_int and '5:00' not in t_int.split('Previsto hoy')[1].split('Ronda')[0], t_int[:250])

            # --- EMOM: orden de las estaciones dentro de cada ronda ---
            focus('Goblet squat')
            order = []
            for _ in range(4):
                cur = pg.locator('.card.item.focused')
                order.append((cur.locator('.item-name').inner_text(), pg.inner_text('.current .current-top span >> nth=0')))
                confirm()
            expected = [('Goblet squat', 'Ronda 1 de 3'), ('Plancha lateral', 'Ronda 1 de 3'), ('Farmer carry', 'Ronda 1 de 3'), ('Goblet squat', 'Ronda 2 de 3')]
            check('EMOM: estación 1, 2, 3 de la ronda 1 y después la ronda 2', order == expected, order)

            # --- Contexto equivalente en otra plantilla ---
            pg.click('#btn-finish'); pg.wait_for_selector('#btn-finish-confirm'); pg.click('#btn-finish-confirm'); pg.wait_for_timeout(300)
            d3 = json.loads(v2.read_text())
            d3['templates'].append({'id': 'ejemplo-cardio', 'name': 'Ejemplo · Cardio', 'blocks': [
                {'id': 'c', 'type': 'sets', 'items': [{'exercise': 'rower', 'sets': 1, 'target': {'time': 600}, 'fields': ['time']}]},
                {'id': 'i', 'type': 'intervals', 'rounds': 2, 'items': [{'exercise': 'rower', 'sets': 2, 'target': {'time': 60}, 'fields': ['time', 'watts']}]}]})
            v3 = root / 'v3.json'; v3.write_text(json.dumps(d3))
            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('#btn-import-tpl')
            pg.set_input_files('#tpl-input', str(v3)); pg.wait_for_selector('#btn-tpl-confirm'); pg.click('#btn-tpl-confirm'); pg.locator('.tpl-card', has_text='Cardio').wait_for()
            pg.locator('.tpl-card', has_text='Ejemplo · Cardio').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            t_c = pg.locator('.card.item.focused').inner_text()
            check('Otra rutina, mismo contexto (series, tiempo): usa la referencia y dice de dónde viene', 'Última vez' in t_c and 'Full body' in t_c, t_c[:200])
            check('Lo previsto manda: 10:00 previstos aunque la última vez fueran 5:00', '10:00' in pg.inner_text('.current .step-val'), pg.inner_text('.current .step-val'))
            pg.locator('.card.item', has_text='Remo ergómetro').nth(1).locator('.item-head').click(); pg.wait_for_timeout(150)
            check('Otra rutina, contexto distinto (intervalos con vatios): sin referencia', 'Sin referencias anteriores en este contexto' in pg.locator('.card.item.focused').inner_text())

            check('Sin errores de JavaScript', not errors, errors)
            check('Ninguna petición externa', not external, external[:3])
            b.close()
    finally:
        srv.terminate(); shutil.rmtree(root, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
