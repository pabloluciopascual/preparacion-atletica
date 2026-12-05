"""Pruebas del paso 4: historial, filtros, calendario, correcciones y actividades.

Uso: python3 tests/test_history.py   (usa docs/ejemplo-plantillas.json)
"""
import json, shutil, socket, subprocess, sys, tempfile, time, datetime
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parents[1]
EXAMPLE = APP_DIR / 'docs' / 'ejemplo-plantillas.json'
PORT = 8774
BASE = f'http://localhost:{PORT}/preparacion-atletica/'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('OK   ' if cond else 'FALLO') + ' ' + name + (f' — {detail}' if detail and not cond else ''))

def main():
    root = Path(tempfile.mkdtemp())
    shutil.copytree(APP_DIR, root / 'preparacion-atletica', ignore=shutil.ignore_patterns('tests', '.git'))
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', str(root)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(('localhost', PORT), 0.2).close(); break
        except OSError: time.sleep(0.1)
    today = datetime.date.today().isoformat()
    yesterday = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context(bypass_csp=True, service_workers='block', viewport={'width': 375, 'height': 812}, accept_downloads=True)
            pg = ctx.new_page(); errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            q = lambda js, arg=None: pg.evaluate("async (arg) => { const db = await import('./js/db.js'); const se = await import('./js/session.js'); " + js + " }", arg)

            pg.goto(BASE + '#/entrenar'); pg.wait_for_selector('#btn-import-tpl')
            q("await db.setMeta('autoRest', false);")
            pg.set_input_files('#tpl-input', str(EXAMPLE)); pg.click('#btn-tpl-confirm'); pg.wait_for_selector('.tpl-card')

            # ---------- Sesión de gimnasio por la mañana ----------
            pg.locator('.tpl-card').get_by_text('Empezar').click(); pg.wait_for_selector('.current')
            sid = pg.evaluate("location.hash.split('/')[2]")
            def focus(name):
                pg.locator('.item-head', has_text=name).first.click(); pg.wait_for_selector('.card.item.focused'); pg.wait_for_timeout(120)
            def confirm():
                pg.click('#btn-confirm'); pg.wait_for_timeout(250)
            focus('Sentadilla trasera')
            pg.locator('.current .step-val').first.click(); pg.fill('dialog.sheet input', '80'); pg.click('dialog.sheet .btn.primary'); pg.wait_for_timeout(100)
            confirm(); confirm()
            pg.click('#btn-adjust'); pg.click('#adj-sets-plus'); pg.click('#btn-adj-save'); pg.wait_for_timeout(300)
            focus('Dominada supina')
            pg.click('#btn-adjust'); pg.click('#btn-adj-sub'); pg.wait_for_selector('#sub-search'); pg.fill('#sub-search', 'goblet')
            pg.click('.ex-row[data-ex="goblet-squat"]'); pg.click('[data-reason="equipment"]'); pg.click('#btn-sub-confirm'); pg.wait_for_timeout(300)
            confirm()
            focus('Salto horizontal')
            pg.click('#btn-adjust'); pg.click('#btn-adj-omit'); pg.click('[data-reason="time"]'); pg.click('#btn-omit-confirm'); pg.wait_for_timeout(300)
            pg.click('#btn-finish'); pg.wait_for_selector('#finish-rpe')
            pg.click('#finish-rpe .chip[data-v="7"]')
            check('RPE con descripción al terminar', 'Muy duro' in pg.inner_text('#finish-rpe-desc'))
            pg.click('#btn-finish-confirm'); pg.wait_for_timeout(400)
            q("await se.mutateSession(arg, s => { s.startedAt = new Date(new Date().setHours(8, 0, 0, 0)).toISOString(); s.endedAt = new Date(new Date().setHours(9, 5, 0, 0)).toISOString(); });", sid)

            # ---------- Historial ----------
            pg.click('.tabbar a[data-route="historial"]'); pg.wait_for_selector('#btn-new-activity')
            check('Pestaña Historial en la barra', pg.locator('.tabbar a').count() == 4)
            check('La sesión terminada aparece en el historial', pg.locator('.entry.gym').count() == 1)
            g = pg.inner_text('.entry.gym')
            check('Marcas de ajustes, omisiones y sustitución en la lista', 'Ajustada' in g and 'Omisiones' in g and 'Sustitución' in g, g)
            check('Duración calculada inicio → fin', '1 h 05 min' in g, g)

            # ---------- Actividad: surf por la tarde, mismo día ----------
            pg.click('#btn-new-activity'); pg.wait_for_selector('#sport-grid')
            check('Fecha de hoy rellenada por defecto', pg.input_value('#a-date') == today)
            check('Deportes habituales en el orden inicial', pg.locator('.sport-btn').all_inner_texts()[:6] == ['Surf', 'Running', 'Ciclismo', 'Surfskate', 'Pádel', 'Tenis'], pg.locator('.sport-btn').all_inner_texts())
            pg.click('#btn-save-activity'); pg.wait_for_timeout(200)
            check('Sin deporte no se guarda', pg.locator('#btn-save-activity').count() == 1)
            pg.click('.sport-btn[data-sport="surf"]'); pg.wait_for_timeout(100)
            pg.click('#btn-save-activity'); pg.wait_for_timeout(200)
            check('Sin duración no se guarda', pg.locator('#btn-save-activity').count() == 1 and len(q("return await db.getAll('sportActivities');")) == 0)
            pg.fill('#adur-h', '2'); pg.fill('#adur-m', '0'); pg.check('#adur-approx'); pg.fill('#a-time', '17:30')
            pg.fill('#m-location', 'El Puig'); pg.fill('#m-waveHeight', '1,2'); pg.fill('#m-waves', '14'); pg.fill('#m-seaConditions', 'Levante, algo de viento')
            pg.click('#m-techRating .chip[data-v="4"]'); pg.click('#a-type .chip[data-v="recreational"]')
            pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')
            surf = q("return (await db.getAll('sportActivities'))[0];")
            check('Surf guardado con métricas propias', surf['metrics'] == {'location': 'El Puig', 'waveHeight': 1.2, 'waves': 14, 'seaConditions': 'Levante, algo de viento', 'techRating': 4}, surf['metrics'])
            check('Duración aproximada y tipo guardados', surf['durationMin'] == 120 and surf['durationApprox'] is True and surf['type'] == 'recreational')
            check('RPE no indicado = desconocido (null), no 0', surf['rpe'] is None and surf['hrAvg'] is None)
            check('Dos actividades el mismo día (gimnasio por la mañana, surf por la tarde)', pg.locator('.entry').count() == 2 and pg.locator('.week').count() == 1)

            # ---------- Running: ritmo calculado ----------
            pg.click('#btn-new-activity'); pg.click('.sport-btn[data-sport="running"]'); pg.wait_for_selector('#m-distanceKm')
            pg.fill('#a-date', yesterday); pg.fill('#adur-h', '0'); pg.fill('#adur-m', '50'); pg.fill('#m-distanceKm', '10')
            check('Running: ritmo calculado a partir de duración y distancia', '5:00 min/km' in pg.inner_text('#derived'), pg.inner_text('#derived'))
            pg.click('#arpe .chip[data-v="6"]'); pg.fill('#a-hr', '152')
            pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')
            run = [a for a in q("return await db.getAll('sportActivities');") if a['sport'] == 'running'][0]
            check('Running: solo se guardan los datos introducidos (no el ritmo calculado)', run['metrics'] == {'distanceKm': 10} and run['rpe'] == 6 and run['hrAvg'] == 152, run)
            pg.click('#btn-new-activity'); pg.click('.sport-btn[data-sport="running"]'); pg.wait_for_selector('#m-paceSecPerKm')
            pg.fill('#adur-m', '30'); pg.fill('#m-paceSecPerKm', '6:00')
            check('Running: distancia calculada a partir de duración y ritmo', 'Distancia calculada: 5 km' in pg.inner_text('#derived'), pg.inner_text('#derived'))
            check('Running: desnivel positivo disponible', pg.locator('#m-elevationM').count() == 1)
            check('Sin aviso de incoherencia con solo dos datos', pg.is_hidden('#consistency-warn'))
            pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')

            # ---------- Running: formato del ritmo y aviso de incoherencia ----------
            pg.click('#btn-new-activity'); pg.click('.sport-btn[data-sport="running"]'); pg.wait_for_selector('#m-paceSecPerKm')
            pg.fill('#m-paceSecPerKm', '5:75')
            check('Ritmo con segundos ≥ 60: aviso de formato', 'no válido' in pg.inner_text('#m-paceSecPerKm-hint').lower())
            pg.click('#a-type .chip[data-v="training"]')
            check('El texto del ritmo se conserva al tocar otras opciones', pg.input_value('#m-paceSecPerKm') == '5:75')
            pg.fill('#adur-h', '1'); pg.fill('#adur-m', '0'); pg.fill('#m-distanceKm', '10')
            pg.click('#btn-save-activity'); pg.wait_for_timeout(200)
            check('No se guarda con un ritmo mal escrito', pg.locator('#btn-save-activity').count() == 1)
            pg.fill('#m-paceSecPerKm', '5:00'); pg.wait_for_timeout(100)
            w = pg.inner_text('#consistency-warn') if pg.is_visible('#consistency-warn') else ''
            check('Aviso discreto si duración, distancia y ritmo no cuadran', 'no cuadran' in w and '50 min' in w and '1 h 00 min' in w, w)
            pg.fill('#adur-h', '0'); pg.fill('#adur-m', '51'); pg.wait_for_timeout(100)
            check('Sin aviso dentro de la tolerancia (5 %)', pg.is_hidden('#consistency-warn'))
            pg.fill('#adur-m', '55'); pg.wait_for_timeout(100)
            check('Con 10 % de diferencia y duración exacta, aviso', pg.is_visible('#consistency-warn'))
            pg.check('#adur-approx'); pg.wait_for_timeout(100)
            check('Con duración aproximada la tolerancia es mayor (15 %)', pg.is_hidden('#consistency-warn'))
            pg.uncheck('#adur-approx'); pg.fill('#adur-h', '1'); pg.fill('#adur-m', '0'); pg.fill('#m-elevationM', '120')
            pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')
            inc = [a for a in q("return await db.getAll('sportActivities');") if a['sport'] == 'running' and a['durationMin'] == 60][0]
            check('Los datos incoherentes se guardan tal cual, sin corregirlos', inc['metrics'] == {'distanceKm': 10, 'paceSecPerKm': 300, 'elevationM': 120}, inc['metrics'])

            # ---------- Ciclismo (desplazamiento) y natación ----------
            pg.click('#btn-new-activity'); pg.click('.sport-btn[data-sport="cycling"]'); pg.wait_for_selector('#m-distanceKm')
            pg.fill('#adur-m', '30'); pg.fill('#m-distanceKm', '12'); pg.click('#a-type .chip[data-v="commute"]')
            check('Ciclismo: velocidad media calculada', 'Velocidad media: 24 km/h' in pg.inner_text('#derived'), pg.inner_text('#derived'))
            pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')
            check('Ciclismo marcado como desplazamiento', any(a['type'] == 'commute' for a in q("return await db.getAll('sportActivities');")))
            pg.click('#btn-new-activity'); pg.click('#btn-more-sports'); pg.wait_for_selector('.ex-row[data-sport="swimming"]')
            pg.click('.ex-row[data-sport="swimming"]'); pg.wait_for_selector('#m-distanceM')
            pg.fill('#adur-m', '30'); pg.fill('#m-distanceM', '1500'); pg.check('#adur-approx'); pg.click('#m-water .chip[data-v="pool"]')
            check('Natación: ritmo por 100 m calculado, aproximado si la duración lo es', '≈ 2:00 /100 m' in pg.inner_text('#derived'), pg.inner_text('#derived'))
            pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')

            # ---------- Deporte personalizado reutilizable y botones estables ----------
            for i in range(2):
                pg.click('#btn-new-activity'); pg.click('#btn-more-sports'); pg.wait_for_selector('#new-sport-name')
                if i == 0:
                    pg.fill('#new-sport-name', 'Escalada'); pg.click('#btn-sport-create')
                else:
                    check('Deporte personalizado reutilizable sin escribirlo de nuevo', pg.locator('.ex-row[data-sport="custom-escalada"]').count() == 1)
                    pg.click('.ex-row[data-sport="custom-escalada"]')
                pg.wait_for_selector('#m-distanceKm'); pg.fill('#adur-h', '1'); pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')
            check('El deporte personalizado se guarda una sola vez', len(q("return await db.getMeta('customSports');")) == 1)
            slots = q("return await db.getMeta('sportSlots');")
            check('Botones estables: Escalada ocupa el hueco del menos usado sin reordenar el resto',
                  slots == ['surf', 'running', 'cycling', 'custom-escalada', 'padel', 'tennis'], slots)

            # ---------- Filtros ----------
            pg.click('#btn-filters'); pg.select_option('#f-sport', 'running'); pg.click('#f-apply'); pg.wait_for_timeout(300)
            check('Filtro por deporte', pg.locator('.entry').count() == 3 and pg.locator('.entry.gym').count() == 0)
            pg.click('#btn-filters'); pg.click('#f-clear'); pg.wait_for_timeout(300)
            pg.click('#btn-filters'); pg.select_option('#f-template', 'ejemplo-full-body'); pg.click('#f-apply'); pg.wait_for_timeout(300)
            check('Filtro por rutina', pg.locator('.entry').count() == 1 and pg.locator('.entry.gym').count() == 1)
            pg.click('#btn-filters'); pg.select_option('#f-template', ''); pg.select_option('#f-exercise', 'goblet-squat'); pg.click('#f-apply'); pg.wait_for_timeout(300)
            check('Filtro por ejercicio (incluye sustitutos)', pg.locator('.entry.gym').count() == 1)
            pg.click('#btn-filters'); pg.click('#f-clear'); pg.wait_for_timeout(200)
            pg.click('#btn-filters'); pg.fill('#f-from', today); pg.dispatch_event('#f-from', 'change'); pg.click('#f-apply'); pg.wait_for_timeout(300)
            check('Filtro por fechas (todo menos la carrera de ayer)', pg.locator('.entry').count() == 8, pg.locator('.entry').count())
            pg.locator('#filter-chips .chip').first.click(); pg.wait_for_timeout(300)
            check('Quitar un filtro desde su etiqueta', pg.locator('.entry').count() == 9, pg.locator('.entry').count())

            # ---------- Calendario y vista recordada ----------
            pg.click('#view-cal'); pg.wait_for_selector('#hist-cal')
            pg.evaluate("location.reload()"); pg.wait_for_selector('#btn-new-activity'); pg.wait_for_timeout(200)
            check('El historial recuerda la última vista (calendario)', pg.locator('#hist-cal').count() == 1)
            cell = pg.locator(f'.cal-cell[data-day="{today}"]')
            check('Calendario: marcas de gimnasio y de otras actividades en el día', cell.locator('.dot.gym').count() == 1 and cell.locator('.dot.sport').count() >= 1)
            cell.click(); pg.wait_for_timeout(200)
            check('Calendario: al tocar un día se listan sus actividades', pg.locator('#hist-cal .entry').count() >= 2)
            pg.click('#view-list'); pg.wait_for_selector('#hist-list')

            # ---------- Detalle de la sesión: tres capas ----------
            pg.click('.entry.gym'); pg.wait_for_selector('#btn-delete-session')
            d = pg.inner_text('#view')
            check('Detalle: planificado, ajuste y realizado diferenciados', 'Planificado' in d and 'Ajuste' in d and 'Realizado' in d, d[:200])
            check('Detalle: sustitución y omisión con su motivo', 'Material ocupado' in d and 'Falta de tiempo' in d)
            pg.click('#edit-duration'); pg.fill('#sdur-h', '1'); pg.fill('#sdur-m', '15'); pg.check('#sdur-approx'); pg.click('#sdur-save'); pg.wait_for_timeout(300)
            s = q("return await db.get('sessions', arg);", sid)
            check('Corregir la duración (aproximada) queda registrado', s['durationMin'] == 75 and s['durationApprox'] and s['correctedAt'] and any(l['type'] == 'edit-duration' for l in s['log']))
            pg.click('#edit-rpe'); pg.click('#srpe .chip[data-v="7"]'); pg.click('#srpe-save'); pg.wait_for_timeout(300)
            check('Quitar el RPE lo deja como desconocido', q("return (await db.get('sessions', arg)).rpe;", sid) is None)
            pg.locator('.set-row.done[data-seg="fuerza/1"]').first.click(); pg.wait_for_selector('#hset-save')
            pg.locator('dialog.sheet .step-btn').nth(3).click(); pg.click('#hset-save'); pg.wait_for_timeout(300)
            reps = q("return (await se.setsOf(arg)).filter(s => s.itemId === 'fuerza/1').map(s => s.values.reps);", sid)
            check('Corregir una serie desde el historial', reps[0] == 6, reps)
            pg.locator('.set-row.done[data-seg="fuerza/1"]').nth(1).click(); pg.click('#hset-delete'); pg.click('dialog.sheet .btn.danger'); pg.wait_for_timeout(300)
            check('Eliminar una serie desde el historial', len(q("return (await se.setsOf(arg)).filter(s => s.itemId === 'fuerza/1');", sid)) == 1)
            check('Registro cronológico de cambios visible', 'Registro de cambios' in pg.inner_text('#view'))
            pg.click('.tabbar a[data-route="historial"]'); pg.wait_for_selector('.entry.gym')
            check('La sesión aparece como corregida en la lista', 'Corregida' in pg.inner_text('.entry.gym'))

            # ---------- Corregir y eliminar actividad ----------
            pg.locator('.entry.sport', has_text='Surf').click(); pg.wait_for_selector('#btn-delete-activity')
            check('Formulario de corrección con los datos guardados', pg.input_value('#m-location') == 'El Puig' and pg.input_value('#adur-h') == '2')
            pg.fill('#m-waves', '16'); pg.click('#btn-save-activity'); pg.wait_for_selector('#btn-new-activity')
            surf = [a for a in q("return await db.getAll('sportActivities');") if a['sport'] == 'surf'][0]
            check('Corrección de la actividad registrada', surf['metrics']['waves'] == 16 and any(l['type'] == 'edit' for l in surf['log']))
            pg.locator('.entry.sport', has_text='Surf').click(); pg.click('#btn-delete-activity'); pg.click('dialog.sheet .btn.danger'); pg.wait_for_selector('#btn-new-activity')
            check('Eliminar actividad con confirmación', not any(a['sport'] == 'surf' for a in q("return await db.getAll('sportActivities');")))

            # ---------- Eliminar la sesión ----------
            pg.click('.entry.gym'); pg.click('#btn-delete-session'); pg.click('dialog.sheet .btn.danger'); pg.wait_for_selector('#btn-new-activity')
            check('Eliminar sesión: desaparece del historial y sus series se borran',
                  pg.locator('.entry.gym').count() == 0 and q("return (await db.getByIndex('sets', 'sessionId', arg)).length;", sid) == 0)
            snaps = q("return (await db.listSnapshots()).map(s => s.reason);")
            check('Copia interna antes de eliminar sesión y actividad', 'Antes de eliminar una sesión' in snaps and 'Antes de eliminar una actividad' in snaps, snaps)

            # ---------- Copia de seguridad ----------
            exp = q("const bk = await import('./js/backup.js'); return await bk.buildExport();")
            check('La copia incluye actividades y deportes personalizados', len(exp['data']['sportActivities']) == 7 and any(m['key'] == 'customSports' for m in exp['data']['meta']))
            check('Sin errores de JavaScript', not errors, errors)
            b.close()
    finally:
        srv.terminate(); shutil.rmtree(root, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} pruebas superadas')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
