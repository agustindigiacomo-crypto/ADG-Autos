/* Cotización InfoAuto de los usados que ofrecen los clientes en adgautos.com.ar,
   con la cuenta de ADG en Inet (CreditCar). La cotización es SOLO para ADG.

   Qué ve el cliente: las listas para elegir su auto. Nunca un precio: por eso no hay
   ninguna ruta pública que los devuelva, ni siquiera "escondida" en el navegador.
   GET  /marcas                           → [{ id, nombre }]
   GET  /modelos/:marca                   → [{ id, nombre, anios }]
   GET  /versiones/:marca/:modelo/:anio   → [{ id, nombre }]
   POST /consulta                         → recibe el auto del cliente; responde sin precio

   Qué ve ADG:
   GET  /c/:codigo                        → la cotización, con la clave del panel
   GET  /estado                           → diagnóstico, sin datos sensibles

   Solo sabe leer el cotizador de Inet: no puede tocar préstamos, solicitudes ni cuentas. */

import { paginaClave, paginaCotizacion, paginaAviso } from './paginas.js';

const DIA = 86400;
const PAUSA_LOGIN = 15 * 60;      // si Inet rechaza el ingreso, no reintentar: evita bloquear la cuenta
const DURACION_SESION = 6 * 3600;
const GUARDAR_CONSULTA = 180 * DIA;
const MAX_VERSIONES = 35;         // Cloudflare permite 50 pedidos externos por consulta
const AGENTE = 'ADG-Autos-Tasacion/1.0 (+https://adgautos.com.ar)';

class ErrorInet extends Error {
    constructor(codigo, estado, detalle) { super(codigo); this.codigo = codigo; this.estado = estado; this.detalle = detalle; }
}

/* ---------- Sesión en Inet ---------- */

let ingresoEnCurso = null; // dos consultas a la vez comparten un solo ingreso

function buscarToken(j) {
    for (const o of [j, j?.data, j?.user, j?.usuario]) {
        const t = o?.token ?? o?.accessToken ?? o?.access_token;
        if (typeof t === 'string' && t) return t;
    }
    return null;
}

async function ingresar(env) {
    if (!env.INET_USUARIO || !env.INET_CLAVE) throw new ErrorInet('faltan_credenciales');
    const pausa = await env.KV.get('login:pausa', 'json');
    if (pausa) throw new ErrorInet('login_en_pausa', pausa.estado, pausa.detalle);

    const r = await fetch(env.INET_API + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': AGENTE },
        body: JSON.stringify({ [env.CAMPO_USUARIO]: env.INET_USUARIO, [env.CAMPO_CLAVE]: env.INET_CLAVE }),
        signal: AbortSignal.timeout(8000)
    });
    const respuesta = await r.text();
    if (r.status >= 500) throw new ErrorInet('inet_error', r.status); // Inet caído: no es problema de la clave
    let j = null;
    try { j = JSON.parse(respuesta); } catch { /* respuesta vacía o no JSON */ }
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const token = buscarToken(j);

    if (!r.ok || (!cookie && !token)) {
        const detalle = limpiar(r.ok ? 'Ingresó pero no devolvió una sesión' : JSON.stringify(j?.message ?? j?.error ?? '').slice(0, 300), env);
        await env.KV.put('login:pausa', JSON.stringify({ estado: r.status, detalle }), { expirationTtl: PAUSA_LOGIN });
        throw new ErrorInet('login_rechazado', r.status, detalle);
    }
    const sesion = { cookie, token };
    await env.KV.put('login:sesion', JSON.stringify(sesion), { expirationTtl: DURACION_SESION });
    return sesion;
}

function ingresarUnaVez(env) {
    ingresoEnCurso ??= ingresar(env).finally(() => { ingresoEnCurso = null; });
    return ingresoEnCurso;
}

function limpiar(texto, env) {
    for (const s of [env.INET_CLAVE, env.INET_USUARIO]) if (s) texto = texto.split(s).join('***');
    return texto;
}

async function inet(env, ruta) {
    let sesion = await env.KV.get('login:sesion', 'json') ?? await ingresarUnaVez(env);
    for (let intento = 0; ; intento++) {
        const headers = { Accept: 'application/json', 'User-Agent': AGENTE };
        if (sesion.cookie) headers.Cookie = sesion.cookie;
        if (sesion.token) headers.Authorization = 'Bearer ' + sesion.token;
        const r = await fetch(env.INET_API + '/sife/cotizador/' + ruta, { headers, signal: AbortSignal.timeout(8000) });
        if (r.ok) return r.json();
        await r.body?.cancel();
        if (r.status === 401 && intento === 0) { // sesión vencida: ingresar de nuevo, una sola vez
            await env.KV.delete('login:sesion');
            sesion = await ingresarUnaVez(env);
            continue;
        }
        throw new ErrorInet('inet_error', r.status);
    }
}

/* ---------- Consultas (se guardan un día: la guía no cambia de una hora a la otra) ---------- */

async function conCache(env, ctx, clave, traer) {
    const guardado = await env.KV.get('v1:' + clave, 'json');
    if (guardado !== null) return guardado;
    const valor = await traer();
    const vacio = Array.isArray(valor) ? !valor.length : !valor.precio;
    if (!vacio) ctx.waitUntil(env.KV.put('v1:' + clave, JSON.stringify(valor), { expirationTtl: DIA }));
    return valor;
}

const lista = v => { if (!Array.isArray(v)) throw new ErrorInet('respuesta_inesperada'); return v; };
const numero = v => { const n = Number(v); return n > 0 ? Math.round(n) : 0; };

const marcas = (env, ctx) => conCache(env, ctx, 'marcas', async () =>
    lista(await inet(env, 'marcas')).map(m => ({ id: m.value, nombre: m.label })));

const modelos = (env, ctx, marca) => conCache(env, ctx, `modelos:${marca}`, async () =>
    lista(await inet(env, `modelos/${marca}`)).map(m => ({ id: m.id, nombre: m.nombre, anios: m.anios })));

const versiones = (env, ctx, marca, modelo, anio) => conCache(env, ctx, `versiones:${marca}:${modelo}:${anio}`, async () =>
    lista(await inet(env, `versiones/${marca}/${modelo}/${anio}`)).map(v => ({ id: v.value, nombre: v.label })));

const precio = (env, ctx, version, anio) => conCache(env, ctx, `precio:${version}:${anio}`, async () =>
    ({ precio: numero(await inet(env, `precio/${version}/${anio}`)) }));

/* ---------- Consultas de clientes ---------- */

const CODIGO = /^[A-HJ-NP-Z2-9]{10}$/;
const id = v => /^\d{1,9}$/.test(String(v ?? '')) ? String(v) : null;
const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function leerConsulta(crudo) {
    if (crudo.length > 3000) return null;
    let j;
    try { j = JSON.parse(crudo); } catch { return null; }
    if (!j || !CODIGO.test(j.codigo) || !/^(19|20)\d\d$/.test(String(j.anio))) return null;
    const c = {
        codigo: j.codigo, anio: String(j.anio),
        marca: texto(j.marca, 60), modelo: texto(j.modelo, 60), version: texto(j.version, 120),
        km: texto(j.km, 12), combustible: texto(j.combustible, 20), transmision: texto(j.transmision, 20),
        estado: texto(j.estado, 20), service: texto(j.service, 4), papeles: texto(j.papeles, 4),
        marcaId: id(j.marcaId), modeloId: id(j.modeloId), versionId: id(j.versionId),
        // Si InfoAuto no respondía cuando el cliente cargó la web, llega el valor de la guía CCA
        cca: Array.isArray(j.cca) ? j.cca.slice(0, 40).map(v => ({ nombre: texto(v?.nombre, 120), precio: numero(v?.precio) })).filter(v => v.precio) : []
    };
    return c.marca && c.modelo && ((c.marcaId && c.modeloId) || c.cca.length) ? c : null;
}

// Una versión sin precio en Inet no tiene que tirar abajo las demás
const precioOCero = (env, ctx, version, anio) => precio(env, ctx, version, anio).then(p => p.precio, e => {
    if (e.codigo === 'inet_error' && e.estado >= 400 && e.estado < 500 && e.estado !== 401 && e.estado !== 429) return 0;
    throw e;
});

async function cotizar(env, ctx, c) {
    if (!c.marcaId || !c.modeloId) return null;
    const todas = await versiones(env, ctx, c.marcaId, c.modeloId, c.anio);
    const elegida = todas.filter(v => String(v.id) === c.versionId);
    const aCotizar = elegida.length ? elegida : todas.slice(0, MAX_VERSIONES);
    const items = [];
    for (let i = 0; i < aCotizar.length; i += 5) {   // de a 5, para no cargar a Inet
        items.push(...await Promise.all(aCotizar.slice(i, i + 5).map(async v =>
            ({ nombre: v.nombre, precio: await precioOCero(env, ctx, v.id, c.anio) }))));
    }
    return { fecha: Date.now(), items, exacta: elegida.length === 1, faltan: elegida.length ? 0 : todas.length - aCotizar.length };
}

async function guardarCotizacion(env, ctx, c) {
    const cot = await cotizar(env, ctx, c);
    if (cot) await env.KV.put('cotizacion:' + c.codigo, JSON.stringify(cot), { expirationTtl: GUARDAR_CONSULTA });
    return cot;
}

async function recibirConsulta(request, env, ctx) {
    const c = leerConsulta(await request.text());
    if (!c) return { error: 'datos' };
    if (await env.KV.get('consulta:' + c.codigo, 'json')) return { ok: true }; // no se pisa una ya recibida
    c.fecha = Date.now();
    await env.KV.put('consulta:' + c.codigo, JSON.stringify(c), { expirationTtl: GUARDAR_CONSULTA });
    // Se cotiza en el momento, después de responderle al cliente
    ctx.waitUntil(guardarCotizacion(env, ctx, c).catch(e => console.error('Cotizar', c.codigo, e.codigo ?? e.name, e.estado ?? '')));
    return { ok: true };
}

/* ---------- Panel privado ---------- */

async function firma(clave) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const f = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('panel-adg-v1'));
    return [...new Uint8Array(f)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function iguales(a, b) {
    let d = a.length ^ b.length;
    for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
}

async function panel(request, env, ctx, codigo, ip) {
    const html = (cuerpo, status = 200, extra = {}) => new Response(cuerpo, {
        status,
        headers: {
            'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow',
            'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
            ...extra
        }
    });
    if (!env.PANEL_CLAVE || env.PANEL_CLAVE.length < 8) {
        return html(paginaAviso('Falta configurar el acceso', 'Cargá el secreto PANEL_CLAVE (8 caracteres o más) en Cloudflare.'), 503);
    }
    const valida = await firma(env.PANEL_CLAVE);

    if (request.method === 'POST') {
        if (!(await env.LIMITE_ESTRICTO.limit({ key: 'clave:' + ip })).success) return html(paginaClave('Demasiados intentos. Esperá un minuto.'), 429);
        const escrita = String((await request.formData()).get('clave') ?? '');
        if (!iguales(await firma(escrita || ' '), valida)) return html(paginaClave('La clave no es correcta.'), 401);
        return html('', 303, {
            Location: '/c/' + codigo,
            'Set-Cookie': `adg_panel=${valida}; Path=/c/; Max-Age=${365 * DIA}; HttpOnly; Secure; SameSite=Lax`
        });
    }

    const cookie = (request.headers.get('Cookie') ?? '').match(/(?:^|;\s*)adg_panel=([0-9a-f]{64})/)?.[1] ?? '';
    // Sin la clave no se dice nada del auto, ni si el código existe
    if (!iguales(cookie, valida)) return html(paginaClave(), 401);

    const c = await env.KV.get('consulta:' + codigo, 'json');
    if (!c) return html(paginaAviso('No encuentro esta consulta', 'Puede tardar unos segundos en aparecer: probá actualizar. Los datos del auto están en el WhatsApp del cliente.'), 404);
    let cot = await env.KV.get('cotizacion:' + codigo, 'json'), motivo = null;
    if (!cot) {
        try { cot = await guardarCotizacion(env, ctx, c); }
        catch (e) { motivo = e.codigo ?? 'sin_conexion'; console.error('Panel', codigo, motivo, e.estado ?? ''); }
    }
    return html(paginaCotizacion(c, cot, motivo));
}

async function estado(env, ctx) {
    try {
        const m = lista(await inet(env, 'marcas'));
        return { ok: true, marcas: m.length, panel: (env.PANEL_CLAVE ?? '').length >= 8 };
    } catch (e) {
        return { ok: false, motivo: e.codigo ?? 'sin_conexion', estado: e.estado, detalle: e.detalle };
    }
}

const RUTAS = [
    [/^\/marcas$/, marcas],
    [/^\/modelos\/(\d{1,9})$/, modelos],
    [/^\/versiones\/(\d{1,9})\/(\d{1,9})\/((?:19|20)\d\d)$/, versiones],
    [/^\/estado$/, estado]
];

export default {
    async fetch(request, env, ctx) {
        const origen = request.headers.get('Origin');
        const permitido = env.ORIGENES.split(',').includes(origen);
        const { pathname } = new URL(request.url);
        const responder = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), {
            status,
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': status === 200 && request.method === 'GET' && pathname !== '/estado' ? 'public, max-age=3600' : 'no-store',
                Vary: 'Origin',
                ...(permitido ? { 'Access-Control-Allow-Origin': origen } : {})
            }
        });

        const ip = request.headers.get('CF-Connecting-IP') ?? 'sin-ip';

        const privada = pathname.match(/^\/c\/([^/]+)$/);
        if (privada && CODIGO.test(privada[1]) && ['GET', 'POST'].includes(request.method)) {
            if (!(await env.LIMITE.limit({ key: ip })).success) return responder({ error: 'demasiadas_consultas' }, 429);
            return panel(request, env, ctx, privada[1], ip);
        }
        if (pathname === '/consulta' && request.method === 'POST') {
            if (!permitido) return responder({ error: 'origen' }, 403);
            if (!(await env.LIMITE_ESTRICTO.limit({ key: 'consulta:' + ip })).success) return responder({ error: 'demasiadas_consultas' }, 429);
            const r = await recibirConsulta(request, env, ctx);
            return responder(r, r.ok ? 200 : 400);
        }
        if (request.method !== 'GET') return responder({ error: 'metodo' }, 405);
        // Solo la web de ADG. /estado se puede abrir directo en el navegador para ver si anda.
        if (!permitido && pathname !== '/estado') return responder({ error: 'origen' }, 403);

        if (!(await env.LIMITE.limit({ key: ip })).success) return responder({ error: 'demasiadas_consultas' }, 429);

        for (const [patron, accion] of RUTAS) {
            const m = pathname.match(patron);
            if (!m) continue;
            try {
                return responder(await accion(env, ctx, ...m.slice(1)));
            } catch (e) {
                console.error('InfoAuto', pathname, e.codigo ?? e.name, e.estado ?? '', e.detalle ?? '');
                return responder({ error: 'no_disponible' }, 502);
            }
        }
        return responder({ error: 'no_existe' }, 404);
    }
};
