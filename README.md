# Visualizador WhatsApp

Bot privado de WhatsApp que convierte cada archivo recibido en un enlace temporal a un visualizador web. No crea una biblioteca ni conserva los archivos multimedia.

## Flujo

1. Se recibe un archivo en el WhatsApp secundario.
2. Baileys lo descarga en un directorio temporal del servidor.
3. Se genera un enlace aleatorio para abrir el reproductor web.
4. El navegador reproduce el archivo original. El audio usa Web Audio API para dibujar un visualizador en tiempo real.
5. El archivo se elimina al vencer el TTL (15 minutos por defecto).

Los archivos multimedia no se guardan en una base de datos ni en el repositorio. La carpeta de autenticación de WhatsApp sí se conserva para no tener que vincular el dispositivo en cada reinicio.

## Compatibilidad inicial

- Video: MP4 y otros formatos que admita el navegador/dispositivo.
- Audio: MP3, OGG, WAV, FLAC, M4A y otros formatos que admita el navegador.
- Imágenes: formatos que admita el navegador.
- Documentos que no sean audio/video/imagen: se rechazan.

No se transcodifica ni comprime el archivo. La compatibilidad final depende del códec y del navegador. Si el navegador no puede decodificar un archivo, esta primera versión no lo convierte.

## Requisitos

- Node.js 22 o superior.
- Un servidor con almacenamiento temporal y una URL HTTPS pública.
- Una cuenta secundaria de WhatsApp para vincular como dispositivo.

## Instalación

```bash
npm install
cp .env.example .env
npm start
```

Escanea el QR que aparece en la consola con WhatsApp > Dispositivos vinculados.

Configura `BASE_URL` con la URL pública del servidor, sin barra final. Sin ella el bot no podrá crear enlaces utilizables desde el teléfono.

## Variables

| Variable | Valor inicial | Uso |
|---|---:|---|
| `PORT` | `3000` | Puerto HTTP |
| `BASE_URL` | vacío | URL HTTPS pública |
| `MEDIA_TTL_MINUTES` | `15` | Minutos antes de borrar el archivo |
| `TEMP_DIR` | `/tmp/wa-visualizer` | Carpeta temporal |
| `AUTH_DIR` | `./auth_info` | Credenciales de WhatsApp |
| `MAX_MEDIA_BYTES` | `0` | Límite opcional; 0 = sin límite configurado |

## Privacidad y límites

- Cada enlace usa un identificador aleatorio no predecible.
- El archivo deja de estar disponible al expirar o reiniciar el proceso.
- Los archivos se guardan solo en disco temporal mientras el enlace está activo.
- No se comprime ni se modifica el contenido multimedia.
- El navegador debe admitir el formato/códec original.
- Baileys es una integración no oficial con WhatsApp. Usala de forma personal y respetando las condiciones de WhatsApp.

## Estado

Primera base funcional en preparación. Antes de usarla públicamente hay que configurar la URL HTTPS y vincular el número secundario.
