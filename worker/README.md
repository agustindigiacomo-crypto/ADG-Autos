# Cotización InfoAuto de los usados que ofrecen los clientes

Cuando un cliente completa la tasación en adgautos.com.ar, este servicio cotiza su auto en InfoAuto
con la cuenta de ADG en Inet (CreditCar). En el WhatsApp llega un link privado: se abre
solo en los teléfonos autorizados y muestra el valor. El cliente nunca recibe un precio, ni en la página ni en el mensaje.

Solo puede leer el cotizador de Inet.

## Puesta en marcha

1. Cloudflare → **Workers & Pages → Create → Import a repository** → `ADG-Autos`.
   - Project name: `adg-infoauto`
   - Root directory (Advanced settings): `worker`
   - Lo demás queda como viene. **Deploy**.
2. En `adg-infoauto` → **Settings → Variables and Secrets → Add**, tipo **Secret**:
   - `INET_USUARIO`: el usuario de Inet
   - `INET_CLAVE`: la clave de Inet
3. Abrir `https://adg-infoauto.<subdominio>.workers.dev/estado`. Tiene que decir `"ok":true`.
   Enseguida, abrir `/activar` en el teléfono de ADG y tocar el botón. El primero que lo hace queda
   como dueño y la activación se cierra (`"panel":true`).
4. Poner esa dirección (sin `/estado` ni barra final) en `CONFIG.infoautoAPI`, en `script.js`.

Para sumar otro teléfono: abrir cualquier consulta en uno autorizado → **Autorizar otro teléfono**.
Si se pierde un teléfono: en Cloudflare, KV `adg-infoauto`, borrar las claves `telefono:…` y
`panel:activado`, y activar de nuevo.

## Si deja de andar

La consulta llega igual. Si Inet está caído, el link muestra el valor de la guía CCA. `/estado` dice el motivo:

| motivo | qué hacer |
|---|---|
| `faltan_credenciales` | Cargar los secretos de Inet |
| `login_rechazado` / `login_en_pausa` | Cambió la clave de Inet: actualizar `INET_CLAVE` y esperar 15 minutos (no reintenta antes, para no bloquear la cuenta) |
| `inet_error` / `sin_conexion` | Inet caído o cambió su sistema |

Las consultas se guardan 180 días, sin nombre ni teléfono del cliente. Los valores de InfoAuto, 24 horas. Pruebas: `npm test`.
