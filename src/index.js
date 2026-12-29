import 'dotenv/config';
import express from 'express';
import pino from 'pino';
import { timingSafeEqual } from 'node:crypto';
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTemporaryMedia,
  getTemporaryMedia,
  initializeMediaStore,
  startMediaCleanup
} from './media-store.js';

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const port = Number(process.env.PORT || 3000);
const baseUrl = String(process.env.BASE_URL || '').replace(/\/$/, '');
const authDir = path.resolve(process.env.AUTH_DIR || './auth_info');
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '8kb' }));

let whatsappSocket = null;
let whatsappRegistered = false;
let pairingRequestActive = false;

function validPanelPassword(candidate) {
  const configured = String(process.env.PANEL_PASSWORD || '');
  if (configured.length < 16 || typeof candidate !== 'string') return false;
  const a = Buffer.from(configured);
  const b = Buffer.from(candidate);
  return a.length === b.length && timingSafeEqual(a, b);
}

function waitForSocketOpen(socket, timeoutMs = 15000) {
  if (socket.ws?.readyState === 1) return Promise.resolve(true);
  return new Promise(resolve => {
    let finished = false;
    const finish = value => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.ev.off('connection.update', onUpdate);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const onUpdate = update => {
      if (update.connection === 'open' || socket.ws?.readyState === 1) finish(true);
      else if (update.connection === 'close') finish(false);
    };
    socket.ev.on('connection.update', onUpdate);
  });
}

if (!baseUrl) {
  logger.warn('BASE_URL is empty. WhatsApp links will not be usable outside this server.');
}

app.disable('x-powered-by');
app.get('/health', (_request, response) => response.json({ ok: true }));

app.get('/connect', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.type('html').send(`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vincular WhatsApp</title>
<style>body{margin:0;background:#10131a;color:#f2f4f8;font:16px system-ui;display:grid;min-height:100vh;place-items:center}.card{width:min(420px,calc(100% - 40px));background:#1b202b;border:1px solid #343b49;border-radius:18px;padding:24px;box-sizing:border-box}label{display:block;margin:16px 0 6px;color:#b9c1ce}input,button{box-sizing:border-box;width:100%;padding:13px;border-radius:10px;border:1px solid #465064;background:#111722;color:white;font:inherit}button{margin-top:18px;background:#d9e2f2;color:#10131a;border:0;font-weight:700}small{color:#aab4c3}#result{margin-top:18px;overflow-wrap:anywhere;font-size:1.2rem;font-weight:700}</style></head>
<body><main class="card"><h2>Vincular WhatsApp</h2><p><small>Ingresá el número de la cuenta secundaria con código de país. No uses el símbolo +.</small></p>
<form id="pair"><label for="phone">Número de WhatsApp</label><input id="phone" inputmode="numeric" autocomplete="tel" placeholder="54911XXXXXXXX" required minlength="8" maxlength="15">
<label for="password">Clave del panel</label><input id="password" type="password" autocomplete="current-password" required>
<button id="submit" type="submit">Generar código de vinculación</button></form><div id="result" aria-live="polite"></div><p><small>En tu teléfono: WhatsApp → Dispositivos vinculados → Vincular con número de teléfono.</small></p>
<script>const form=document.querySelector('#pair'),result=document.querySelector('#result'),button=document.querySelector('#submit');form.addEventListener('submit',async e=>{e.preventDefault();button.disabled=true;result.textContent='Solicitando código…';try{const r=await fetch('/api/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone:document.querySelector('#phone').value,password:document.querySelector('#password').value})});const data=await r.json();if(!r.ok)throw new Error(data.error||'No se pudo generar el código');result.textContent=data.code||data.message||'Solicitud completada';}catch(error){result.textContent=error.message;}finally{button.disabled=false;}});</script></main></body></html>`);
});

app.post('/api/pair', async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!validPanelPassword(request.body?.password)) {
    return response.status(401).json({ error: 'Clave incorrecta o PANEL_PASSWORD no configurada.' });
  }
  if (whatsappRegistered) return response.status(409).json({ error: 'WhatsApp ya está vinculado. No hace falta otro código.' });
  if (!whatsappSocket) return response.status(503).json({ error: 'WhatsApp todavía está iniciando. Esperá unos segundos.' });
  if (pairingRequestActive) return response.status(409).json({ error: 'Ya hay una solicitud de código en curso.' });

  const phone = String(request.body?.phone || '').replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(phone)) return response.status(400).json({ error: 'Ingresá el número internacional, solo dígitos (8 a 15).' });

  pairingRequestActive = true;
  try {
    const ready = await waitForSocketOpen(whatsappSocket);
    if (!ready) return response.status(503).json({ error: 'WhatsApp no abrió la conexión. Volvé a intentar en unos segundos.' });
    if (whatsappRegistered) return response.status(409).json({ error: 'La cuenta ya quedó vinculada.' });
    const code = await whatsappSocket.requestPairingCode(phone);
    logger.info('Pairing code generated from the protected connection panel');
    return response.json({ code, message: 'Ingresá este código en WhatsApp.' });
  } catch (error) {
    logger.error({ error }, 'Pairing code request failed');
    return response.status(502).json({ error: 'No se pudo generar el código. Revisá el número e intentá nuevamente.' });
  } finally {
    pairingRequestActive = false;
  }
});

app.get('/v/:id', (request, response) => {
  const record = getTemporaryMedia(request.params.id);
  if (!record) return response.status(404).send('Este visualizador expiró o ya no existe.');

  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.sendFile(path.join(currentDir, '..', 'public', 'player.html'));
});

app.get('/media/:id', (request, response) => {
  const record = getTemporaryMedia(request.params.id);
  if (!record) return response.status(404).send('Archivo temporal vencido.');

  response.setHeader('Content-Type', record.mimeType);
  response.setHeader('Content-Disposition', `inline; filename="${record.filename.replace(/["\\\\]/g, '_')}"`);
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.sendFile(record.path, error => {
    if (error && !response.headersSent) response.status(error.statusCode || 500).end();
  });
});

app.get('/meta/:id', (request, response) => {
  const record = getTemporaryMedia(request.params.id);
  if (!record) return response.status(404).json({ error: 'expired' });

  response.setHeader('Cache-Control', 'no-store');
  response.json({
    kind: record.kind,
    mimeType: record.mimeType,
    filename: record.filename,
    size: record.size,
    expiresAt: record.expiresAt
  });
});

app.listen(port, () => logger.info({ port }, 'Visualizer web server ready'));

async function handleIncomingMessage(socket, message) {
  if (!message.message || message.key.fromMe) return;
  if (message.key.remoteJid?.endsWith('@g.us') || message.key.remoteJid?.endsWith('@broadcast')) return;

  const sender = message.key.remoteJid;
  try {
    const result = await createTemporaryMedia(message, socket, logger);
    if (result.error === 'unsupported') {
      await socket.sendMessage(sender, { text: 'Ese archivo no es compatible todavía. Enviá un audio, video o imagen.' });
      return;
    }

    const link = baseUrl ? `${baseUrl}${result.urlPath}` : result.urlPath;
    await socket.sendMessage(sender, {
      text: `Tu visualizador está listo:\n${link}\n\nEl enlace vence en ${Math.max(1, Number(process.env.MEDIA_TTL_MINUTES || 15))} minutos.`
    });
    logger.info({ id: result.record.id, kind: result.record.kind, bytes: result.record.size }, 'Temporary visualizer created');
  } catch (error) {
    const messageText = error.message === 'MEDIA_LIMIT_EXCEEDED'
      ? 'El archivo supera el límite configurado para este servidor.'
      : 'No pude procesar ese archivo. Probá nuevamente con otro formato.';
    logger.error({ error, sender }, 'Incoming media processing failed');
    await socket.sendMessage(sender, { text: messageText }).catch(() => {});
  }
}

async function connectWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  whatsappRegistered = Boolean(state.creds.registered);
  const socket = makeWASocket({
    auth: state,
    logger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage: async () => undefined
  });

  whatsappSocket = socket;
  socket.ev.on('creds.update', saveCreds);
  socket.ev.on('connection.update', update => {
    if (update.connection === 'open') {
      whatsappRegistered = true;
      logger.info('WhatsApp connected');
    }
    if (update.connection === 'close') {
      whatsappSocket = null;
      const statusCode = update.lastDisconnect?.error?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        logger.error('WhatsApp session logged out. Remove auth_info and pair again.');
        return;
      }
      logger.warn({ statusCode }, 'WhatsApp disconnected; reconnecting');
      setTimeout(() => connectWhatsApp().catch(error => logger.error(error)), 3000);
    }
  });

  socket.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const message of messages) await handleIncomingMessage(socket, message);
  });
}

await initializeMediaStore();
startMediaCleanup(logger);
await connectWhatsApp();
