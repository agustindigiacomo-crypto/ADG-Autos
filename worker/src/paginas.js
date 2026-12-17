// Páginas privadas de ADG (se abren desde el link que llega en el WhatsApp)

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pesos = n => '$\u00a0' + Number(n).toLocaleString('es-AR');
const fecha = ms => new Date(ms).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const marco = (titulo, cuerpo) => `<!DOCTYPE html>
<html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(titulo)}</title>
<style>
*{box-sizing:border-box;margin:0}
body{background:#f5f5f5;color:#111;font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{background:#0a0a0a;color:#fff;padding:16px 20px;font-weight:700;letter-spacing:.04em}
main{max-width:560px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:1.35rem;line-height:1.25}
p{margin-top:6px;color:#555}
.caja{background:#fff;border:1px solid #e2e2e2;border-radius:8px;padding:20px;margin-top:20px}
.rotulo{font-size:.85rem;color:#666}
.valor{font-size:2.1rem;font-weight:700;line-height:1.2;margin-top:2px;font-variant-numeric:tabular-nums}
.valor.rango{font-size:1.5rem}
ul{list-style:none;padding:0;margin-top:14px}
li{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid #eee;font-size:.92rem}
li b{white-space:nowrap;font-variant-numeric:tabular-nums}
button{width:100%;padding:14px;font-size:1rem;font-weight:700;color:#fff;background:#0a0a0a;border:0;border-radius:6px}
button:focus-visible{outline:3px solid #7a9cff;outline-offset:2px}
button.suave{margin-top:28px;background:none;color:#333;border:1px solid #bbb;font-weight:500}
.caja button{margin:0}
.link{margin:0;color:#111;overflow-wrap:anywhere;user-select:all}
.interes{color:#111;margin-top:2px}
</style></head><body><header>ADG Autos</header><main>${cuerpo}</main></body></html>`;

export const paginaActivar = () => marco('ADG Autos', `
<h1>Autorizar este teléfono</h1><p>Va a poder ver las cotizaciones de los usados que llegan por la web, sin escribir ninguna clave.</p>
<form method="post" class="caja"><button>Autorizar este teléfono</button></form>`);

export const paginaInvitacion = link => marco('ADG Autos', `
<h1>Autorizar otro teléfono</h1><p>Abrí este link en el otro teléfono. Dura 10 minutos y sirve una sola vez.</p>
<div class="caja"><p class="link">${esc(link)}</p></div>`);

export const paginaAviso = (titulo, texto) => marco('ADG Autos', `<h1>${esc(titulo)}</h1><p>${esc(texto)}</p>`);

function cajaValores(fuente, items, pie) {
    const conPrecio = items.filter(i => i.precio).sort((a, b) => a.precio - b.precio);
    if (!conPrecio.length) return `<div class="caja"><div class="rotulo">${fuente}</div><p>No tiene precio cargado para este auto y año.</p></div>`;
    const min = conPrecio[0].precio, max = conPrecio.at(-1).precio;
    const uno = conPrecio.length === 1;
    return `<div class="caja"><div class="rotulo">${fuente}</div>
${min === max ? `<div class="valor">${pesos(min)}</div>` : `<div class="valor rango">${pesos(min)} a ${pesos(max)}</div>`}
<p>${esc(pie)}</p>
${uno ? '' : `<ul>${conPrecio.map(i => `<li><span>${esc(i.nombre)}</span><b>${pesos(i.precio)}</b></li>`).join('')}</ul>`}</div>`;
}

export function paginaCotizacion(c, cot, motivo) {
    const auto = `${c.marca} ${c.modelo} ${c.anio}`;
    const datos = [c.km && `${c.km} km`, c.combustible, c.transmision].filter(Boolean).join(' · ');
    const estado = [c.estado && `Estado ${c.estado.toLowerCase()}`, c.service && `service al día: ${c.service.toLowerCase()}`, c.papeles && `papeles al día: ${c.papeles.toLowerCase()}`].filter(Boolean).join(' · ');
    let valores = '';
    if (cot) {
        const pie = [cot.exacta ? 'Valor de la versión que eligió el cliente, sin ajustar por km ni estado.' : 'El cliente no indicó una versión de la lista: estos son los valores de ese año, sin ajustar por km ni estado.',
            cot.faltan > 0 ? `Hay ${cot.faltan} versiones más en Inet.` : '', `Consultado el ${fecha(cot.fecha)}.`].filter(Boolean).join(' ');
        valores = cajaValores('InfoAuto', cot.items, pie);
    } else {
        const clave = ['login_rechazado', 'login_en_pausa', 'faltan_credenciales'].includes(motivo);
        valores = `<div class="caja"><div class="rotulo">InfoAuto</div><p>${motivo
            ? (clave ? 'Inet no aceptó el ingreso. Revisá el usuario y la clave cargados en Cloudflare.' : 'Inet no está respondiendo. Actualizá esta página en unos minutos y se cotiza de nuevo.')
            : 'InfoAuto no respondía cuando entró esta consulta.'}</p></div>`;
    }
    if (c.cca?.length) valores += cajaValores('Guía CCA', c.cca, 'Valor de respaldo, sin ajustar por km ni estado.');
    return marco(auto, `<h1>${esc(auto)}</h1>${c.version ? `<p>${esc(c.version)}</p>` : ''}<p>${esc(datos)}</p><p>${esc(estado)}</p>
${valores}${c.interes ? `<div class="caja"><div class="rotulo">Le interesa</div><p class="interes">${esc(c.interes)}</p></div>` : ''}<p class="rotulo" style="margin-top:16px">Consulta ${esc(c.codigo)} · recibida el ${fecha(c.fecha)}</p>
<form method="post" action="/invitar"><button class="suave">Autorizar otro teléfono</button></form>`);
}
