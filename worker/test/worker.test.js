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
const PANEL = 'https://w.prueba';
const galleta = r => r.headers.get('Set-Cookie')?.split(';')[0];
async function entrar(s) { const r = await s.pedir('/activar', PANEL, 'POST'); return { r, cookie: galleta(r) }; }
const PRECIO = /30[.,]?300|34[.,]?100/;

test('la consulta se cotiza y solo se ve en un teléfono autorizado', async () => {
    const s = simular();
    const r = await mandar(s);
    assert.deepEqual(r.cuerpo, { ok: true });
    const sinPermiso = await s.pedir('/c/ABCDEFGH23', null);
    assert.equal(sinPermiso.status, 401);
    assert.doesNotMatch(sinPermiso.texto, PRECIO);
    assert.doesNotMatch(sinPermiso.texto, /AMAROK/);
    const { r: ingreso, cookie } = await entrar(s);
    assert.equal(ingreso.status, 200);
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
test('solo el primer teléfono se activa solo; abrir la página no activa', async () => {
    const s = simular(); await mandar(s);
    assert.equal(galleta(await s.pedir('/activar', null)), undefined);
    assert.ok((await entrar(s)).cookie);
    const segundo = await entrar(s);
    assert.equal(segundo.r.status, 403); assert.equal(segundo.cookie, undefined);
    assert.equal((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, 'adg_panel=' + 'a'.repeat(64))).status, 401);
});
test('otra web no puede activar ni invitar', async () => {
    const s = simular();
    assert.equal((await s.pedir('/activar', 'https://otra.com', 'POST')).status, 403);
    const { cookie } = await entrar(s);
    assert.equal((await s.pedir('/invitar', 'https://otra.com', 'POST', undefined, cookie)).status, 403);
});
test('autorizar otro teléfono: link de un solo uso, solo desde uno autorizado', async () => {
    const s = simular(); await mandar(s);
    assert.equal((await s.pedir('/invitar', PANEL, 'POST')).status, 401);
    const { cookie } = await entrar(s);
    const ruta = (await s.pedir('/invitar', PANEL, 'POST', undefined, cookie)).texto.match(/\/activar\/[0-9a-f]{64}/)[0];
    assert.equal((await s.pedir(ruta, null)).status, 200);
    const otro = galleta(await s.pedir(ruta, PANEL, 'POST'));
    assert.match((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, otro)).texto, /34\.100\.000/);
    assert.equal((await s.pedir(ruta, PANEL, 'POST')).status, 410);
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
test('muestra el auto que le interesa', async () => {
    const s = simular(); await mandar(s, { interes: 'Peugeot 308 2017 · $ 18.600.000' });
    assert.match((await s.pedir('/c/ABCDEFGH23', null, 'GET', undefined, (await entrar(s)).cookie)).texto, /Le interesa.*Peugeot 308 2017/s);
    const s2 = simular(); await mandar(s2);
    assert.doesNotMatch((await s2.pedir('/c/ABCDEFGH23', null, 'GET', undefined, (await entrar(s2)).cookie)).texto, /Le interesa/);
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
test('si Inet cambia los campos del login, /estado lo dice', async () => {
    const e = await simular({ campos: ['a', 'b'] }).pedir('/estado', null);
    assert.equal(e.cuerpo.estado, 422); assert.match(e.cuerpo.detalle, /usuario: Usuario es requerido/);
});
test('solo el cotizador, solo la web de ADG, con límite', async () => {
    const s = simular();
    assert.equal((await s.pedir('/marcas', 'https://otra.com')).status, 403);
    assert.equal((await s.pedir('/prestamos')).status, 404);
    assert.equal(s.consultas, 0);
    assert.equal((await simular({ limite: false }).pedir('/marcas')).status, 429);
    assert.equal((await mandar(simular({ limite: false }))).status, 429);
});
