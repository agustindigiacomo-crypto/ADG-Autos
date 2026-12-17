// Inet y Cloudflare simulados, con la forma real de las respuestas del cotizador (dic 2026)
import worker from '../src/index.js';

const DATOS = {
    'marcas': [{ value: 1, label: 'ACURA' }, { value: 46, label: 'VOLKSWAGEN' }],
    'modelos/46': [{ id: 39, nombre: 'AMAROK', anios: [2026, 2025, 2020] }],
    'versiones/46/39/2020': [
        { value: 460862, label: 'AMAROK 20TD 4X2 DC COMFORT. 180HP L/17' },
        { value: 460865, label: 'AMAROK 20TD 4X2 DC HIGHLINE 180HP A L17' }],
    'precio/460862/2020': 30300000,
    'precio/460865/2020': 34100000
};

export function simular({ clave = 'buena', limite = true, campos = ['usuario', 'contrasenia'] } = {}) {
    const kv = new Map();
    let sesion = 0;
    const s = {
        ingresos: 0, consultas: 0, caido: false,
        vencerSesion() { sesion++; },
        env: {
            INET_API: 'https://inet.prueba/api', ORIGENES: 'https://adgautos.com.ar,https://www.adgautos.com.ar',
            CAMPO_USUARIO: campos[0], CAMPO_CLAVE: campos[1], INET_USUARIO: 'agustin', INET_CLAVE: clave,
            KV: {
                get: async k => kv.has(k) ? JSON.parse(kv.get(k)) : null,
                put: async (k, v) => { kv.set(k, v); }, delete: async k => { kv.delete(k); }
            },
            LIMITE: { limit: async () => ({ success: limite }) },
            LIMITE_ESTRICTO: { limit: async () => ({ success: limite }) }
        },
        async pedir(ruta, origen = 'https://adgautos.com.ar', method = 'GET', body = undefined, cookie = null) {
            const tareas = [];
            const r = await worker.fetch(new Request('https://w.prueba' + ruta, { method, body, headers: { ...(origen ? { Origin: origen } : {}), ...(cookie ? { Cookie: cookie } : {}) } }),
                s.env, { waitUntil: p => tareas.push(p) });
            await Promise.all(tareas);
            const texto = await r.text();
            let cuerpo = texto;
            try { cuerpo = JSON.parse(texto); } catch { /* es una página */ }
            return { status: r.status, headers: r.headers, cuerpo, texto };
        }
    };
    globalThis.fetch = async (url, op) => {
        if (s.caido) return new Response('', { status: 503 });
        if (url.endsWith('/auth/login')) {
            s.ingresos++;
            const c = JSON.parse(op.body);
            await new Promise(r => setTimeout(r, 5));
            if (!c.usuario || !c.contrasenia) return Response.json({ success: false, errors: [{ field: 'usuario', message: 'Usuario es requerido' }, { field: 'contrasenia', message: 'Contraseña es requerida' }] }, { status: 422 });
            return c.contrasenia === 'buena'
                ? new Response('{}', { headers: { 'Set-Cookie': `s=${sesion}; HttpOnly` } })
                : Response.json({ message: `Clave mala para ${c.usuario}` }, { status: 400 });
        }
        s.consultas++;
        if (op.headers.Cookie !== `s=${sesion}`) return Response.json({ message: 'Se requiere encabezado de autorizacion' }, { status: 401 });
        const d = DATOS[url.split('/cotizador/')[1]];
        return d === undefined ? new Response('', { status: 404 }) : Response.json(d);
    };
    return s;
}
