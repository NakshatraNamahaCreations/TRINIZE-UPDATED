import { createReadStream } from 'node:fs';
import { access, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Config } from '../config.js';
import { storageSettings, type StorageSettings } from './storage-config.js';

/**
 * Uploaded files, by name (`<uuid>.<ext>`). Every file keeps one address in the database and in the apps —
 * `${PUBLIC_URL}/files/<name>` — wherever it is actually kept; only this module knows where that is.
 */
export interface Storage {
  readonly kind: 'local' | 's3';
  put(name: string, body: Buffer): Promise<void>;
  /** keep a file already written to disk (a video): read from disk as it goes, never held whole in memory; `path` is used up */
  putFile(name: string, path: string, bytes: number): Promise<void>;
  /** the bytes, or null when there is no such file */
  read(name: string): Promise<Buffer | null>;
  exists(name: string): Promise<boolean>;
  remove(name: string): Promise<void>;
}

/** what each kind of file is served as: S3 must be told, or a PDF downloads instead of opening */
export const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf',
  mp4: 'video/mp4', mov: 'video/quicktime',
};
export const typeOf = (name: string) => TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
/** a stored file's name: what saveUpload makes, and nothing that could climb out of the folder */
export const FILE_NAME = /^[A-Za-z0-9_-]+\.(?:jpg|png|webp|heic|pdf|mp4|mov)$/;

const VIDEO = /\.(?:mp4|mov)$/i;
/** an uploaded photo or PDF this server stored. Videos are accepted on issues only, so they are refused here. */
export const isOwnFile = (config: Pick<Config, 'PUBLIC_URL'>, u: string) => u.startsWith(config.PUBLIC_URL + '/files/') && !VIDEO.test(u);
/** an uploaded video this server stored (issues only) */
export const isOwnVideo = (config: Pick<Config, 'PUBLIC_URL'>, u: string) => u.startsWith(config.PUBLIC_URL + '/files/') && /\/[A-Za-z0-9_-]+\.(?:mp4|mov)$/.test(u);

export class LocalStorage implements Storage {
  readonly kind = 'local' as const;
  constructor(readonly dir: string) {}
  private at(name: string) { return join(this.dir, name); }
  async put(name: string, body: Buffer) { await writeFile(this.at(name), body); }
  /** `path` must be on the same drive as the folder (the upload route writes it there) */
  async putFile(name: string, path: string) { await rename(path, this.at(name)); }
  async read(name: string) { try { return await readFile(this.at(name)); } catch { return null; } }
  async exists(name: string) { try { await access(this.at(name)); return true; } catch { return false; } }
  async remove(name: string) { await unlink(this.at(name)).catch(() => {}); }
}

/** the part of the AWS client this module uses — so tests can stand in for S3 */
export type S3Like = Pick<S3Client, 'send'>;
export type Presign = (client: S3Like, key: { Bucket: string; Key: string }, seconds: number) => Promise<string>;
const awsPresign: Presign = (client, key, seconds) => getSignedUrl(client as S3Client, new GetObjectCommand(key), { expiresIn: seconds });

const missing = (e: unknown) => {
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return x?.name === 'NoSuchKey' || x?.name === 'NotFound' || x?.$metadata?.httpStatusCode === 404;
};

/**
 * A private bucket. Files written before the switch still sit in the local folder until the copy script has
 * run, so reads fall back to it: nothing disappears on the day S3 is turned on.
 */
export class S3Storage implements Storage {
  readonly kind = 's3' as const;
  constructor(
    readonly client: S3Like,
    readonly bucket: string,
    readonly prefix: string,
    readonly linkSeconds: number,
    readonly local: LocalStorage,
    private readonly presign: Presign = awsPresign,
  ) {}
  key(name: string) { return this.prefix + name; }
  async put(name: string, body: Buffer) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.key(name), Body: body, ContentType: typeOf(name), CacheControl: 'private, max-age=31536000, immutable' }));
  }
  async putFile(name: string, path: string, bytes: number) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.key(name), Body: createReadStream(path), ContentLength: bytes, ContentType: typeOf(name), CacheControl: 'private, max-age=31536000, immutable' }));
    await unlink(path).catch(() => {});
  }
  async read(name: string) {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(name) }));
      const bytes = await (r.Body as { transformToByteArray(): Promise<Uint8Array> } | undefined)?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch (e) { if (missing(e)) return this.local.read(name); throw e; }
  }
  async inBucket(name: string) {
    try { await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.key(name) })); return true; } catch (e) { if (missing(e)) return false; throw e; }
  }
  async exists(name: string) { return (await this.local.exists(name)) || this.inBucket(name); }
  async remove(name: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(name) }));
    await this.local.remove(name);
  }
  /** a link to the object that stops working after `linkSeconds` */
  link(name: string) { return this.presign(this.client, { Bucket: this.bucket, Key: this.key(name) }, this.linkSeconds); }
}

export function storageFrom(config: Pick<Config, 'UPLOAD_DIR'>, s: StorageSettings = storageSettings()): Storage {
  const local = new LocalStorage(resolve(config.UPLOAD_DIR));
  if (s.STORAGE !== 's3') return local;
  const client = new S3Client({ region: s.S3_REGION, ...(s.S3_ENDPOINT ? { endpoint: s.S3_ENDPOINT, forcePathStyle: true } : {}) });
  return new S3Storage(client, s.S3_BUCKET!, s.S3_PREFIX, s.S3_LINK_SECONDS, local);
}

/* one store per server; a test can put its own in place */
const stores = new WeakMap<object, Storage>();
export const storageOf = (config: Config): Storage => stores.get(config) ?? (stores.set(config, storageFrom(config)), stores.get(config)!);
export const useStorage = (config: Config, s: Storage) => { stores.set(config, s); };
