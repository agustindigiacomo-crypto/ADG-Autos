/* Pone al día las páginas de /autos/ con la planilla de stock, al momento de abrirlas.
   Las páginas se regeneran solas, pero GitHub puede demorar horas: mientras tanto, esto
   corrige precio, kilómetros y disponibilidad. Si la planilla no responde, la página queda
   como estaba. La lectura de números es la misma que en script.js y generar_autos.py. */
(function () {
    'use strict';
    var tag = document.currentScript, url = tag && tag.getAttribute('data-planilla');
    if (!url || !window.fetch) return;
    var MINIMO_ARS = 1000000;

    function leerCSV(t) {
        var filas = [], fila = [], campo = '', com = false;
        for (var i = 0; i < t.length; i++) {
            var c = t[i];
            if (c === '"') { if (com && t[i + 1] === '"') { campo += '"'; i++; } else com = !com; }
            else if (c === ',' && !com) { fila.push(campo); campo = ''; }
            else if ((c === '\n' || c === '\r') && !com) {
                if (c === '\r' && t[i + 1] === '\n') i++;
                fila.push(campo); filas.push(fila); fila = []; campo = '';
            } else campo += c;
        }
        if (campo || fila.length) { fila.push(campo); filas.push(fila); }
        return filas;
    }
    function numero(v) {
        v = (v || '').replace(/[^\d.,-]/g, '');
        if (/\..*,/.test(v)) v = v.replace(/\./g, '');
        if (/^\d{1,3}([.,]\d{3})+$/.test(v)) return parseInt(v.replace(/[.,]/g, ''), 10);
        return parseFloat(v.replace(',', '.')) || 0;
    }
    function miles(n) { return Math.round(n).toString().replace(/\B(?=(\d{3})+$)/g, '.'); }

    function leerStock(t) {
        var filas = leerCSV(t.replace(/^\uFEFF/, ''));
        var cab = (filas[0] || []).map(function (h) { return h.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); });
        var col = function (n) { return cab.indexOf(n); };
        var id = col('id'), disp = col('disponible'), km = col('km'), tipo = col('tipo');
        var precio = cab.findIndex(function (h) { return /^precio/.test(h); });
        if (id < 0 || disp < 0 || precio < 0 || km < 0 || tipo < 0) return null; // no es la planilla esperada
        var stock = {}, n = 0;
        filas.slice(1).forEach(function (f) {
            var k = (f[id] || '').trim();
            if (!k) return;
            if (((f[disp] || '').trim() || 'SI').toUpperCase() !== 'SI' || stock[k]) return;
            var crudo = f[precio] || '', p = numero(crudo);
            var usd = /usd|u\$s|us\$|u\$d|d[oó]l/i.test(crudo) || /usd|dol/.test(cab[precio]);
            if (!usd && p < MINIMO_ARS) p = 0;
            stock[k] = { cero: (f[tipo] || '').trim().toLowerCase() === '0km', precio: p, usd: usd, km: numero(f[km]) };
            n++;
        });
        return n ? stock : null;
    }
    function textoPrecio(a) { return a.cero || !a.precio ? null : (a.usd ? 'USD ' : '$ ') + miles(a.precio); }

    function ponerAlDia(stock) {
        // Tarjetas (listado y "otras unidades")
        document.querySelectorAll('.car-card[data-auto]').forEach(function (t) {
            var a = stock[t.getAttribute('data-auto')];
            if (!a) { t.remove(); return; }
            var p = t.querySelector('.car-price');
            if (p && !a.cero) { p.innerHTML = '<small>Peritada</small>'; p.prepend(textoPrecio(a) || 'Consultar'); }
        });
        document.querySelectorAll('.ap-h2-count').forEach(function (c) {
            var g = c.closest('.ap-h2').nextElementSibling;
            if (g) c.textContent = g.querySelectorAll('.car-card').length;
        });

        // Ficha
        var ficha = document.querySelector('.ap-info[data-auto]');
        if (!ficha) return;
        var auto = stock[ficha.getAttribute('data-auto')];
        var precio = ficha.querySelector('.modal-price');
        if (!auto) {
            precio.textContent = 'Ya no está disponible';
            ficha.querySelectorAll('.ap-price-note, .ap-entrego, .ap-simular').forEach(function (x) { x.remove(); });
            var wa = ficha.querySelector('.btn-wa');
            var msg = 'Hola! Vi que el ' + ficha.getAttribute('data-nombre') + ' ya no está disponible. Si entra algo parecido, avisame.';
            wa.href = wa.href.split('?')[0] + '?text=' + encodeURIComponent(msg);
            wa.setAttribute('data-origen', 'pagina_vendido');
            wa.innerHTML = '<i class="fab fa-whatsapp"></i> Avisame si entra uno parecido';
            return;
        }
        if (auto.cero) return;
        precio.textContent = textoPrecio(auto) || 'Consultar precio';
        var km = ficha.querySelector('[data-km]');
        if (km) km.textContent = miles(auto.km) + ' km';
        var sim = ficha.querySelector('.ap-simular');
        if (sim) {
            if (auto.precio && !auto.usd) sim.href = '/?simular=' + Math.round(auto.precio) + '#simulador';
            else sim.remove();
        }
    }

    fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then(function (t) { var s = leerStock(t); if (s) ponerAlDia(s); })
        .catch(function () { /* queda la versión generada */ });
})();
