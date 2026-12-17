# Valores InfoAuto para la tasación

Servicio en Cloudflare que consulta el cotizador InfoAuto de Inet (CreditCar) con la cuenta de ADG
y se lo pasa al formulario de tasación de adgautos.com.ar. Solo puede leer el cotizador.

## Puesta en marcha

1. Cloudflare → **Workers & Pages → Create → Import a repository** → `adg-autos`.
   - Project name: `adg-infoauto`
   - Root directory (Advanced settings): `worker`
   - Lo demás queda como viene. **Deploy**.
2. En `adg-infoauto` → **Settings → Variables and Secrets → Add**, tipo **Secret**:
   - `INET_USUARIO`: el usuario de Inet
   - `INET_CLAVE`: la clave de Inet
3. Abrir `https://adg-infoauto.<tu-subdominio>.workers.dev/estado`. Tiene que decir `"ok":true`.
4. Poner esa dirección (sin `/estado`) en `CONFIG.infoautoAPI`, en `script.js`.

## Si deja de andar

La web pasa sola a la guía de la CCA. `/estado` dice el motivo:

| motivo | qué hacer |
|---|---|
| `faltan_credenciales` | Cargar los dos secretos |
| `login_rechazado` / `login_en_pausa` | Cambió la clave de Inet: actualizar `INET_CLAVE` y esperar 15 minutos (no reintenta antes, para no bloquear la cuenta) |
| `inet_error` / `sin_conexion` | Inet caído o cambió su sistema |

Los valores se guardan 24 horas. Pruebas: `npm test`.
