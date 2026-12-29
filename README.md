# Visualizador WhatsApp

Bot privado de WhatsApp que crea un enlace temporal para visualizar cada archivo recibido. No mantiene una biblioteca ni almacena los medios de forma permanente.

## Funcionamiento

1. El usuario envía un archivo al WhatsApp secundario.
2. Baileys lo descarga en una carpeta temporal del servidor.
3. El bot responde con un enlace aleatorio.
4. El navegador reproduce el archivo original; los audios muestran un visualizador en tiempo real con Web Audio API.
5. El archivo se elimina al vencer el enlace (15 minutos por defecto) o al reiniciar el proceso.

La carpeta de autenticación de WhatsApp se conserva para mantener vinculada la sesión. Los archivos multimedia no se guardan en el repositorio ni en una base de datos.

## Formatos

- Video: MP4 y otros formatos admitidos por el navegador/dispositivo.
- Audio: MP3, OGG, WAV, FLAC, M4A y otros formatos admitidos por el navegador.
- Imágenes: formatos admitidos por el navegador.
- Otros documentos: no compatibles en esta primera versión.

**No se comprime ni se transcodifica el archivo.** La reproducción depende del códec que admita el navegador. Si el dispositivo no puede decodificar el archivo original, esta versión no lo convierte.

## Requisitos

- Node.js 22 o superior.
- Servidor con URL HTTPS pública y almacenamiento temporal.
- Número secundario de WhatsApp para vincular como dispositivo.

## Instalación

```bash
npm install
cp .env.example .env
npm start
```

Escanea el QR de la consola con WhatsApp > Dispositivos vinculados. Configura `BASE_URL` con la URL pública HTTPS del servidor, sin barra final.

## Variables

| Variable | Valor inicial | Uso |
|---|---:|---|
| `PORT` | `3000` | Puerto HTTP |
| `BASE_URL` | vacío | URL HTTPS pública |
| `MEDIA_TTL_MINUTES` | `15` | Minutos antes de borrar el archivo |
| `TEMP_DIR` | `/tmp/wa-visualizer` | Carpeta temporal |
| `AUTH_DIR` | `./auth_info` | Credenciales de WhatsApp |
| `MAX_MEDIA_BYTES` | `0` | Límite opcional; 0 = sin límite configurado |

## Privacidad

- Identificadores aleatorios para los enlaces.
- Los medios se borran al expirar; al reiniciar también se limpia la carpeta temporal.
- No se guardan medios en almacenamiento permanente.
- La autenticación de WhatsApp sí se conserva por separado.
- Baileys es una integración no oficial. Usala de forma personal y respetando las condiciones de WhatsApp.

## Estado

Primera implementación subida. Falta desplegarla en un servidor dedicado, configurar HTTPS y vincular el número secundario.
