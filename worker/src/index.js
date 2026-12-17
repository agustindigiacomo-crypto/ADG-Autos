/* Valores InfoAuto para la tasación de adgautos.com.ar, con la cuenta de ADG en Inet (CreditCar).

   La web es pública, así que el usuario y la clave no pueden estar ahí: viven acá como secretos.
   Este servicio SOLO sabe consultar el cotizador. No puede tocar préstamos, solicitudes ni cuentas.

   GET /marcas                              → [{ id, nombre }]
   GET /modelos/:marca                      → [{ id, nombre, anios }]
   GET /versiones/:marca/:modelo/:anio      → [{ id, nombre }]
   GET /precio/:version/:anio               → { precio }
   GET /rango/:marca/:modelo/:anio          → { min, max }   (cuando el cliente no sabe la versión)
   GET /estado                              → diagnóstico, sin datos sensibles                       */

const DIA = 86400;
const PAUSA_LOGIN = 15 * 60;      // si Inet rechaza el ingreso, no reintentar: evita bloquear la cuenta
const DURACION_SESION = 6 * 3600;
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
    const texto = await r.text();
    let j = null;
    try { j = JSON.parse(texto); } catch { /* respuesta vacía o no JSON */ }
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const token = buscarToken(j);

    if (!r.ok || (!cookie && !token)) {
        const detalle = limpiar(r.ok ? 'Ingresó pero no devolvió una sesión' : JSON.stringify(j?.message ?? j?.error ?? '').slice(0, 300), env);
        if (r.status < 500) await env.KV.put('login:pausa', JSON.stringify({ estado: r.status, detalle }), { expirationTtl: PAUSA_LOGIN });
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
    const vacio = Array.isArray(valor) ? !valor.length : !(valor.precio || valor.max);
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

const rango = (env, ctx, marca, modelo, anio) => conCache(env, ctx, `rango:${marca}:${modelo}:${anio}`, async () => {
    const ids = (await versiones(env, ctx, marca, modelo, anio)).map(v => v.id);
    if (ids.length > 30) return { min: 0, max: 0 }; // límite de pedidos por consulta de Cloudflare
    const precios = [];
    for (let i = 0; i < ids.length; i += 5) {       // de a 5, para no cargar a Inet
        const tanda = await Promise.all(ids.slice(i, i + 5).map(id => inet(env, `precio/${id}/${anio}`)));
        precios.push(...tanda.map(numero).filter(Boolean));
    }
    return precios.length ? { min: Math.min(...precios), max: Math.max(...precios) } : { min: 0, max: 0 };
});

async function estado(env, ctx) {
    try {
        const m = lista(await inet(env, 'marcas'));
        return { ok: true, marcas: m.length };
    } catch (e) {
        return { ok: false, motivo: e.codigo ?? 'sin_conexion', estado: e.estado, detalle: e.detalle };
    }
}

const RUTAS = [
    [/^\/marcas$/, marcas],
    [/^\/modelos\/(\d{1,9})$/, modelos],
    [/^\/versiones\/(\d{1,9})\/(\d{1,9})\/((?:19|20)\d\d)$/, versiones],
    [/^\/precio\/(\d{1,9})\/((?:19|20)\d\d)$/, precio],
    [/^\/rango\/(\d{1,9})\/(\d{1,9})\/((?:19|20)\d\d)$/, rango],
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
                'Cache-Control': status === 200 && pathname !== '/estado' ? 'public, max-age=3600' : 'no-store',
                Vary: 'Origin',
                ...(permitido ? { 'Access-Control-Allow-Origin': origen } : {})
            }
        });

        if (request.method !== 'GET') return responder({ error: 'metodo' }, 405);
        // Solo la web de ADG. /estado se puede abrir directo en el navegador para ver si anda.
        if (!permitido && pathname !== '/estado') return responder({ error: 'origen' }, 403);

        const ip = request.headers.get('CF-Connecting-IP') ?? 'sin-ip';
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
