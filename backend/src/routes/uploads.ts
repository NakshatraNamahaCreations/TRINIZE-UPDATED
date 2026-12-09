import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { open, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config.js';
import type { Deps } from '../app.js';
import { userIdFrom } from '../lib/auth.js';
import { badRequest, HttpError } from '../lib/http.js';
import { storageOf } from '../lib/storage.js';
import { storageSettings } from '../lib/storage-config.js';

/** what we accept, checked against the file's own first bytes (not the name or the declared type) */
const SIGNATURES: [string, (b: Buffer) => boolean][] = [
  ['jpg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['png', b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['webp', b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'],
  ['heic', b => b.subarray(4, 8).toString() === 'ftyp' && /^(heic|heix|mif1|msf1)$/.test(b.subarray(8, 12).toString())],
  // notices, receipts and invoices attached to messages
  ['pdf', b => b.subarray(0, 5).toString() === '%PDF-'],
];

/** Check a file by its own first bytes and keep it; answers with its address. Shared by every route that accepts a file. */
export async function saveUpload(config: Config, buf: Buffer) {
  const ext = SIGNATURES.find(([, test]) => test(buf))?.[0];
  if (!ext) throw badRequest('not_an_image', 'Only JPEG, PNG, WebP or HEIC photos and PDF documents can be attached.');
  const name = `${randomUUID()}.${ext}`;
  await storageOf(config).put(name, buf);
  return { url: `${config.PUBLIC_URL}/files/${name}`, bytes: buf.length };
}

/**
 * MP4 and QuickTime files open with an `ftyp` box naming the format ("brand"). Phones record mp42/isom (Android),
 * qt (iPhone .mov) or 3gp4/5 (some older Android cameras). HEIC photos also open with `ftyp`, with brands not listed here.
 */
const MP4_BRANDS = /^(isom|iso[2-9]|mp4[12]|avc1|M4V |M4VP|mmp4|3gp[4-9]|3g2[a-c]|MSNV|dash)$/;
export function videoKind(head: Buffer): 'mp4' | 'mov' | null {
  if (head.length < 12 || head.subarray(4, 8).toString('latin1') !== 'ftyp') return null;
  const brand = head.subarray(8, 12).toString('latin1');
  if (brand === 'qt  ') return 'mov';
  return MP4_BRANDS.test(brand) ? 'mp4' : null;
}
/**
 * Photo upload for issues. Kept on local disk or in a private S3 bucket (lib/storage.ts); either way the
 * address is the same ${PUBLIC_URL}/files/<name>, so the apps don't change.
 */
export const uploadRoutes = ({ config }: Deps): FastifyPluginAsync => async app => {
  const videoMax = storageSettings().VIDEO_MAX_MB * 1024 * 1024;
  const dir = resolve(config.UPLOAD_DIR);

  app.post('/', { config: { rateLimit: { max: 80, timeWindow: '1 minute' } } }, async (req, reply) => {
    await userIdFrom(req, config.JWT_SECRET);
    const file = await req.file();
    if (!file) throw badRequest('no_file', 'Attach a photo.');
    const buf = await file.toBuffer(); // throws past the 8 MB limit
    return reply.status(201).send(await saveUpload(config, buf));
  });

  /**
   * A video for an issue (MP4 or MOV, up to VIDEO_MAX_MB). Written to disk as it arrives — never held whole in
   * memory — checked by its first bytes, then kept like any other file. Only issues accept the address it returns.
   */
  app.post('/video', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    await userIdFrom(req, config.JWT_SECRET);
    const file = await req.file({ limits: { fileSize: videoMax, files: 1 } });
    if (!file) throw badRequest('no_file', 'Attach a video.');
    // beside the uploads, so keeping it on this server is a rename on the same drive
    const part = join(dir, `${randomUUID()}.part`);
    try {
      try {
        await pipeline(file.file, createWriteStream(part));
      } catch (e) {
        if (file.file.truncated || (e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw tooBig(videoMax);
        throw e;
      }
      if (file.file.truncated) throw tooBig(videoMax);
      const head = Buffer.alloc(12);
      const fh = await open(part, 'r');
      try { await fh.read(head, 0, 12, 0); } finally { await fh.close(); }
      const kind = videoKind(head);
      if (!kind) {
        req.log.info({ box: head.subarray(4, 8).toString('latin1'), brand: head.subarray(8, 12).toString('latin1') }, 'video refused: unknown format');
        throw badRequest('not_a_video', 'Only MP4 or MOV videos can be attached.');
      }
      const { size } = await stat(part);
      const name = `${randomUUID()}.${kind}`;
      await storageOf(config).putFile(name, part, size);
      return reply.status(201).send({ url: `${config.PUBLIC_URL}/files/${name}`, bytes: size });
    } finally {
      await unlink(part).catch(() => {});
    }
  });
};

const tooBig = (max: number) => new HttpError(413, 'too_big', `The video is over ${Math.round(max / 1024 / 1024)} MB. Record a shorter clip.`);
