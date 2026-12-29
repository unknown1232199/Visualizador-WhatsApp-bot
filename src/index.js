import 'dotenv/config';
import express from 'express';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTemporaryMedia,
  getTemporaryMedia,
  initializeMediaStore,
  openMediaStream,
  startMediaCleanup
} from './media-store.js';

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const port = Number(process.env.PORT || 3000);
const baseUrl = String(process.env.BASE_URL || '').replace(/\/$/, '');
const authDir = path.resolve(process.env.AUTH_DIR || './auth_info');
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const app = express();

if (!baseUrl) {
  logger.warn('BASE_URL is empty. WhatsApp links will not be usable outside this server.');
}

app.disable('x-powered-by');
app.get('/health', (_request, response) => response.json({ ok: true }));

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
  const socket = makeWASocket({
    auth: state,
    logger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage: async () => undefined
  });

  socket.ev.on('creds.update', saveCreds);
  socket.ev.on('connection.update', update => {
    if (update.qr) {
      logger.info('Scan this QR with WhatsApp > Linked devices');
      qrcode.generate(update.qr, { small: true });
    }

    if (update.connection === 'open') logger.info('WhatsApp connected');
    if (update.connection === 'close') {
      const statusCode = new Boom(update.lastDisconnect?.error).output?.statusCode;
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
