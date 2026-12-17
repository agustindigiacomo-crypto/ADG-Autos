import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simular } from './simulador.js';

const WEB = 'https://adgautos.com.ar';

test('recorre marca → modelo → versión → precio con un solo ingreso', async () => {
    const s = simular();
    assert.deepEqual((await s.pedir('/marcas')).cuerpo[1], { id: 46, nombre: 'VOLKSWAGEN' });
    assert.deepEqual((await s.pedir('/modelos/46')).cuerpo[0].anios.slice(0, 2), [2026, 2025]);
    assert.equal((await s.pedir('/versiones/46/39/2020')).cuerpo[0].id, 460862);
    assert.deepEqual((await s.pedir('/precio/460862/2020')).cuerpo, { precio: 30300000 });
    assert.equal(s.ingresos, 1);
});
test('la segunda consulta igual sale de lo guardado, sin ir a Inet', async () => {
    const s = simular();
    await s.pedir('/precio/460862/2020'); const n = s.consultas;
    await s.pedir('/precio/460862/2020');
    assert.equal(s.consultas, n);
});
test('rango para quien no sabe la versión', async () => {
    assert.deepEqual((await simular().pedir('/rango/46/39/2020')).cuerpo, { min: 30300000, max: 34100000 });
});
test('si vence la sesión, ingresa de nuevo y sigue', async () => {
    const s = simular();
    await s.pedir('/marcas'); s.vencerSesion();
    assert.equal((await s.pedir('/modelos/46')).status, 200);
    assert.equal(s.ingresos, 2);
});
test('consultas simultáneas comparten el ingreso', async () => {
    const s = simular();
    await Promise.all([s.pedir('/marcas'), s.pedir('/modelos/46'), s.pedir('/precio/460862/2020')]);
    assert.equal(s.ingresos, 1);
});
test('clave incorrecta: un intento, pausa, y no muestra usuario ni clave', async () => {
    const s = simular({ clave: 'mala' });
    for (let i = 0; i < 5; i++) assert.equal((await s.pedir('/marcas')).status, 502);
    assert.equal(s.ingresos, 1);
    const e = await s.pedir('/estado', null);
    assert.equal(e.cuerpo.ok, false);
    assert.doesNotMatch(JSON.stringify(e.cuerpo), /mala|agustin/);
});
test('sin credenciales avisa qué falta', async () => {
    assert.equal((await simular({ clave: '' }).pedir('/estado', null)).cuerpo.motivo, 'faltan_credenciales');
});
test('solo responde a la web de ADG y solo al cotizador', async () => {
    const s = simular();
    assert.equal((await s.pedir('/marcas', 'https://otra.com')).status, 403);
    assert.equal((await s.pedir('/marcas', null)).status, 403);
    assert.equal((await s.pedir('/prestamos', WEB)).status, 404);
    assert.equal((await s.pedir('/precio/../../prestamos/1', WEB)).status, 404);
    assert.equal((await s.pedir('/marcas', WEB, 'POST')).status, 405);
    assert.equal(s.consultas, 0);
});
test('límite de consultas por visitante', async () => {
    assert.equal((await simular({ limite: false }).pedir('/marcas')).status, 429);
});
test('Inet caído: error controlado y no queda guardado', async () => {
    const s = simular(); s.caido = true;
    assert.equal((await s.pedir('/marcas')).status, 502);
    s.caido = false;
    assert.equal((await s.pedir('/marcas')).status, 200);
});
