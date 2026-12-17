import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simular } from './simulador.js';

const WEB = 'https://adgautos.com.ar';
const AUTO = {
    codigo: 'ABCDEFGH23', marca: 'VOLKSWAGEN', modelo: 'AMAROK', anio: '2020', version: 'AMAROK 20TD 4X2 DC HIGHLINE 180HP A L17',
    km: '95.000', combustible: 'Diésel', transmision: 'Automática', estado: 'bueno', service: 'Sí', papeles: 'Sí',
    marcaId: '46', modeloId: '39', versionId: 460865
};
const mandar = (s, cambios = {}, origen = WEB) => s.pedir('/consulta', origen, 'POST', JSON.stringify({ ...AUTO, ...cambios }));
async function entrar(s, clave = 'clave-del-panel') {
    const r = await s.pedir('/c/ABCDEFGH23', null, 'POST', new URLSearchParams({ clave }));
    return { r, cookie: r.headers.get('Set-Cookie')?.split(';')[0] };
}
const PRECIO = /30[.,]?300|34[.,]?100/;

test('la consulta se cotiza y solo se ve con la clave', async () => {
    const s = simular();
    const r = await mandar(s);
    assert.deepEqual(r.cuerpo, { ok: true });
    const sinClave = await s.pedir('/c/ABCDEFGH23', null);
    assert.equal(sinClave.status, 401);
    assert.doesNotMatch(sinClave.texto, PRECIO);
    assert.doesNotMatch(sinClave.texto, /AMAROK/);
    const { r: ingreso, cookie } = await entrar(s);
    assert.equal(ingreso.status, 303);
    const p = await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, cookie);
    assert.equal(p.status, 200);
    assert.match(p.texto, /\$\s34\.100\.000/);
    assert.doesNotMatch(p.texto, /30\.300\.000|versiones más/);
});
test('ninguna ruta pública devuelve precios', async () => {
    const s = simular(); await mandar(s);
    for (const ruta of ['/marcas', '/modelos/46', '/versiones/46/39/2020', '/precio/460862/2020', '/rango/46/39/2020', '/consulta', '/estado', '/c/ABCDEFGH23']) {
        assert.doesNotMatch((await s.pedir(ruta)).texto, PRECIO, ruta);
    }
    assert.doesNotMatch((await mandar(s)).texto, PRECIO);
});
test('clave del panel incorrecta o cookie inventada: no entra', async () => {
    const s = simular(); await mandar(s);
    const { r, cookie } = await entrar(s, 'otra');
    assert.equal(r.status, 401); assert.equal(cookie, undefined);
    assert.equal((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, 'adg_panel=' + 'a'.repeat(64))).status, 401);
    assert.equal((await entrar(s, '')).r.status, 401);
});
test('sin PANEL_CLAVE el panel queda cerrado', async () => {
    const s = simular({ panel: '' }); await mandar(s);
    const p = await s.pedir('/c/ABCDEFGH23', null);
    assert.equal(p.status, 503); assert.doesNotMatch(p.texto, PRECIO);
});
test('si no sabe la versión, ADG ve todas las del año', async () => {
    const s = simular(); await mandar(s, { versionId: null, version: '' });
    const p = await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, (await entrar(s)).cookie);
    assert.match(p.texto, /\$\s30\.300\.000 a \$\s34\.100\.000/);
    assert.match(p.texto, /COMFORT/); assert.match(p.texto, /HIGHLINE/);
});
test('Inet caído al consultar: se cotiza al abrir el link', async () => {
    const s = simular(); s.caido = true;
    assert.equal((await mandar(s)).status, 200);
    const { cookie } = await entrar(s);
    assert.match((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, cookie)).texto, /Inet no está respondiendo/);
    s.caido = false;
    assert.match((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, cookie)).texto, /34\.100\.000/);
});
test('respaldo CCA cuando InfoAuto no cargó', async () => {
    const s = simular();
    await mandar(s, { marcaId: undefined, modeloId: undefined, cca: [{ nombre: '2.0 TDI', precio: 33000000 }] });
    const p = await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, (await entrar(s)).cookie);
    assert.match(p.texto, /Guía CCA/); assert.match(p.texto, /33\.000\.000/);
});
test('textos del cliente no pueden inyectar código en el panel', async () => {
    const s = simular(); await mandar(s, { marca: '<script>alert(1)</script>', km: '"><img>' });
    const p = await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, (await entrar(s)).cookie);
    assert.doesNotMatch(p.texto, /<script|<img/);
});
test('rechaza consultas mal formadas o de otra web, y no pisa una existente', async () => {
    const s = simular();
    assert.equal((await mandar(s, {}, 'https://otra.com')).status, 403);
    assert.equal((await mandar(s, { codigo: '../x' })).status, 400);
    assert.equal((await mandar(s, { anio: 'x' })).status, 400);
    assert.equal((await s.pedir('/consulta', WEB, 'POST', 'x'.repeat(5000))).status, 400);
    await mandar(s); await mandar(s, { marca: 'PISADA' });
    assert.doesNotMatch((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, (await entrar(s)).cookie)).texto, /PISADA/);
});
test('listas para el formulario con un solo ingreso a Inet', async () => {
    const s = simular();
    assert.deepEqual((await s.pedir('/marcas')).cuerpo[1], { id: 46, nombre: 'VOLKSWAGEN' });
    assert.equal((await s.pedir('/versiones/46/39/2020')).cuerpo.length, 2);
    assert.equal(s.ingresos, 1);
});
test('si vence la sesión, ingresa de nuevo y sigue', async () => {
    const s = simular(); await s.pedir('/marcas'); s.vencerSesion();
    assert.equal((await s.pedir('/modelos/46')).status, 200); assert.equal(s.ingresos, 2);
});
test('clave de Inet incorrecta: un intento, pausa, y no muestra usuario ni clave', async () => {
    const s = simular({ clave: 'mala' });
    for (let i = 0; i < 5; i++) assert.equal((await s.pedir('/marcas')).status, 502);
    assert.equal(s.ingresos, 1);
    const e = await s.pedir('/estado', null);
    assert.equal(e.cuerpo.ok, false); assert.doesNotMatch(e.texto, /mala|agustin/);
});
test('solo el cotizador, solo la web de ADG, con límite', async () => {
    const s = simular();
    assert.equal((await s.pedir('/marcas', 'https://otra.com')).status, 403);
    assert.equal((await s.pedir('/prestamos')).status, 404);
    assert.equal(s.consultas, 0);
    assert.equal((await simular({ limite: false }).pedir('/marcas')).status, 429);
    assert.equal((await mandar(simular({ limite: false }))).status, 429);
});
