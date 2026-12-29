import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import mime from 'mime-types';
import { downloadMediaMessage } from '@whiskeysockets/baileys';

const tempDir = path.resolve(process.env.TEMP_DIR || path.join(os.tmpdir(), 'wa-visualizer'));
const ttlMs = Math.max(1, Number(process.env.MEDIA_TTL_MINUTES || 15)) * 60_000;
const maxBytes = Math.max(0, Number(process.env.MAX_MEDIA_BYTES || 0));
const items = new Map();

function unwrapMessage(message) {
  let current = message;
  while (current) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current;
}

function findMedia(message) {
  const content = unwrapMessage(message);
  if (!content) return null;

  for (const key of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage']) {
    if (content[key]) return { type: key, media: content[key], message: content };
  }
  return null;
}

function safeFilename(value, fallback) {
  const name = path.basename(String(value || fallback)).replace(/[^a-zA-Z0-9._-]/g, '_');
  return name.slice(0, 120) || fallback;
}

function classify(type, media) {
  const mimeType = String(media.mimetype || (type === 'imageMessage' ? 'image/jpeg' : type === 'videoMessage' ? 'video/mp4' : type === 'audioMessage' ? 'audio/mpeg' : 'application/octet-stream')).split(';')[0].toLowerCase();

  if (mimeType.startsWith('image/')) return { kind: 'image', mimeType };
  if (mimeType.startsWith('video/')) return { kind: 'video', mimeType };
  if (mimeType.startsWith('audio/')) return { kind: 'audio', mimeType };
  return null;
}

export async function initializeMediaStore() {
  await mkdir(tempDir, { recursive: true });
  const entries = await readdir(tempDir, { withFileTypes: true });
  await Promise.all(entries.map(entry => rm(path.join(tempDir, entry.name), { recursive: true, force: true })));
}

export async function createTemporaryMedia(message, socket, logger) {
  const found = findMedia(message.message);
  if (!found) return { error: 'unsupported' };

  const classification = classify(found.type, found.media);
  if (!classification) return { error: 'unsupported' };

  const id = randomUUID().replaceAll('-', '');
  const hintedName = found.media.fileName || `media.${mime.extension(classification.mimeType) || 'bin'}`;
  const filename = safeFilename(hintedName, `media.${id}`);
  const extension = `.${mime.extension(classification.mimeType) || path.extname(filename).slice(1) || 'bin'}`;
  const diskPath = path.join(tempDir, `${id}${extension}`);
  let bytes = 0;

  const source = await downloadMediaMessage(
    message,
    'stream',
    {},
    {
      logger,
      reuploadRequest: socket.updateMediaMessage
    }
  );

  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      bytes += chunk.length;
      if (maxBytes > 0 && bytes > maxBytes) {
        callback(new Error('MEDIA_LIMIT_EXCEEDED'));
        return;
      }
      callback(null, chunk);
    }
  });

  try {
    await pipeline(source, limiter, createWriteStream(diskPath, { flags: 'wx' }));
    const details = await stat(diskPath);
    const record = {
      id,
      path: diskPath,
      filename,
      mimeType: classification.mimeType,
      kind: classification.kind,
      size: details.size,
      expiresAt: Date.now() + ttlMs
    };
    items.set(id, record);
    return { record, urlPath: `/v/${id}` };
  } catch (error) {
    await rm(diskPath, { force: true });
    throw error;
  }
}

export function getTemporaryMedia(id) {
  const record = items.get(id);
  if (!record) return null;
  if (record.expiresAt <= Date.now()) {
    void deleteTemporaryMedia(id);
    return null;
  }
  return record;
}

export async function deleteTemporaryMedia(id) {
  const record = items.get(id);
  if (!record) return;
  items.delete(id);
  await rm(record.path, { force: true });
}

export function startMediaCleanup(logger) {
  const timer = setInterval(async () => {
    const now = Date.now();
    for (const [id, record] of items) {
      if (record.expiresAt <= now) {
        await deleteTemporaryMedia(id).catch(error => logger.error({ error, id }, 'Temporary media cleanup failed'));
      }
    }
  }, 30_000);
  timer.unref();
}

export function openMediaStream(record) {
  return createReadStream(record.path);
}
