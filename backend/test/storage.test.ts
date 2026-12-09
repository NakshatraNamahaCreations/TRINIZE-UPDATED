import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO } from '../src/db/seed.js';
import { storageSettings } from '../src/lib/storage-config.js';
import { LocalStorage, S3Storage, storageFrom, type S3Like } from '../src/lib/storage.js';
import { testApp } from './helpers.js';

/** stands in for S3: keeps objects in memory and answers the four commands the store uses, as S3 would */
class FakeS3 implements S3Like {
  objects = new Map<string, { body: Buffer; type?: string; cache?: string }>();
  calls: string[] = [];
  async send(cmd: unknown): Promise<never> {
    const c = cmd as { input: { Bucket: string; Key: string; Body?: Buffer; ContentType?: string; CacheControl?: string } };
    const id = `${c.input.Bucket}/${c.input.Key}`;
    const gone = () => Object.assign(new Error('not found'), { name: cmd instanceof HeadObjectCommand ? 'NotFound' : 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
    if (cmd instanceof PutObjectCommand) { this.calls.push('put ' + id); this.objects.set(id, { body: c.input.Body!, type: c.input.ContentType, cache: c.input.CacheControl }); return {} as never; }
    if (cmd instanceof GetObjectCommand) { this.calls.push('get ' + id); const o = this.objects.get(id); if (!o) throw gone(); return { Body: { transformToByteArray: async () => new Uint8Array(o.body) } } as never; }
    if (cmd instanceof HeadObjectCommand) { this.calls.push('head ' + id); if (!this.objects.has(id)) throw gone(); return {} as never; }
    if (cmd instanceof DeleteObjectCommand) { this.calls.push('delete ' + id); this.objects.delete(id); return {} as never; }
    throw new Error('unexpected command');
  }
}
/** what a presigned link looks like here: the object and how long it lives */
const presign = async (_c: S3Like, k: { Bucket: string; Key: string }, s: number) => `https://s3.test/${k.Bucket}/${k.Key}?expires=${s}`;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe('storage settings', () => {
  it('keeps files on this server unless S3 is asked for, and refuses S3 without a bucket and region', () => {
    expect(storageSettings({})).toMatchObject({ STORAGE: 'local', S3_PREFIX: 'uploads/', S3_LINK_SECONDS: 3600 });
    expect(() => storageSettings({ STORAGE: 's3' })).toThrow(/S3_BUCKET and S3_REGION/);
    expect(() => storageSettings({ STORAGE: 's3', S3_BUCKET: 'trinize-files' })).toThrow(/S3_REGION/);
    expect(storageSettings({ STORAGE: 's3', S3_BUCKET: 'trinize-files', S3_REGION: 'ap-south-1', S3_PREFIX: 'prod', S3_LINK_SECONDS: '900' }))
      .toMatchObject({ STORAGE: 's3', S3_BUCKET: 'trinize-files', S3_REGION: 'ap-south-1', S3_PREFIX: 'prod/', S3_LINK_SECONDS: 900 });
    expect(() => storageSettings({ STORAGE: 's3', S3_BUCKET: 'b', S3_REGION: 'ap-south-1', S3_LINK_SECONDS: '10' })).toThrow(); // under a minute
  });
});

describe('the S3 store', () => {
  const dir = resolve('uploads-test', 's3unit');
  mkdirSync(dir, { recursive: true });
  const s3 = new FakeS3();
  const store = new S3Storage(s3, 'trinize-files', 'uploads/', 3600, new LocalStorage(dir), presign);

  it('writes under the prefix with the file’s type, so a PDF opens rather than downloads', async () => {
    await store.put('a.pdf', Buffer.from('%PDF-1.4'));
    expect(s3.objects.get('trinize-files/uploads/a.pdf')).toMatchObject({ type: 'application/pdf' });
    await store.put('b.mp4', Buffer.from('x'));
    expect(s3.objects.get('trinize-files/uploads/b.mp4')?.type).toBe('video/mp4');
  });
  it('reads from the bucket, and from this server for files written before the switch', async () => {
    expect((await store.read('a.pdf'))?.toString()).toBe('%PDF-1.4');
    writeFileSync(resolve(dir, 'old.jpg'), jpeg);
    expect(await store.read('old.jpg')).toEqual(jpeg);
    expect(await store.read('none.jpg')).toBeNull();
    expect(await store.exists('old.jpg')).toBe(true);
    expect(await store.exists('a.pdf')).toBe(true);
    expect(await store.exists('none.jpg')).toBe(false);
  });
  it('removes from both places, and hands out links that expire', async () => {
    await store.remove('a.pdf');
    await store.remove('old.jpg');
    expect(s3.objects.has('trinize-files/uploads/a.pdf')).toBe(false);
    expect(existsSync(resolve(dir, 'old.jpg'))).toBe(false);
    expect(await store.link('c.png')).toBe('https://s3.test/trinize-files/uploads/c.png?expires=3600');
  });
});

describe('the real AWS signer', () => {
  it('builds an S3 store from the settings and signs a link that expires (offline, with dummy keys)', async () => {
    const saved = { id: process.env.AWS_ACCESS_KEY_ID, secret: process.env.AWS_SECRET_ACCESS_KEY };
    process.env.AWS_ACCESS_KEY_ID = 'AKIAEXAMPLEEXAMPLE00';
    process.env.AWS_SECRET_ACCESS_KEY = 'dummy-secret-dummy-secret-dummy-secret00';
    try {
      const store = storageFrom({ UPLOAD_DIR: 'uploads-test' }, storageSettings({ STORAGE: 's3', S3_BUCKET: 'trinize-files', S3_REGION: 'ap-south-1' }));
      expect(store).toBeInstanceOf(S3Storage);
      const url = new URL(await (store as S3Storage).link('x.jpg'));
      expect(url.hostname).toBe('trinize-files.s3.ap-south-1.amazonaws.com');
      expect(url.pathname).toBe('/uploads/x.jpg');
      expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
      expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      if (saved.id === undefined) delete process.env.AWS_ACCESS_KEY_ID; else process.env.AWS_ACCESS_KEY_ID = saved.id;
      if (saved.secret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY; else process.env.AWS_SECRET_ACCESS_KEY = saved.secret;
    }
  });
});

describe('the API with files in a private bucket', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  const s3 = new FakeS3();
  let resident: string, admin: string, op: string;
  beforeAll(async () => {
    t = await testApp({ storage: config => new S3Storage(s3, 'trinize-files', 'uploads/', 3600, new LocalStorage(resolve(config.UPLOAD_DIR)), presign) });
    resident = (await t.signIn(DEMO.residentPhone)).accessToken;
    admin = (await t.staffIn()).accessToken;
    op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  });
  afterAll(() => t.close());

  const upload = async (bytes: Buffer, filename: string, type: string) => {
    const b = '----trinize' + Date.now();
    const payload = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`), bytes, Buffer.from(`\r\n--${b}--\r\n`)]);
    const r = await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { authorization: 'Bearer ' + resident, 'content-type': `multipart/form-data; boundary=${b}` }, payload });
    return { status: r.statusCode, body: JSON.parse(r.body) as { url: string; bytes: number } };
  };

  it('stores an upload in the bucket, keeps the same address, and sends each visit on to a link that expires', async () => {
    const up = await upload(jpeg, 'leak.jpg', 'image/jpeg');
    expect(up.status).toBe(201);
    expect(up.body.url).toMatch(/^http:\/\/api\.test\/files\/[0-9a-f-]{36}\.jpg$/);
    const name = up.body.url.split('/').pop()!;
    expect(s3.objects.get('trinize-files/uploads/' + name)).toMatchObject({ type: 'image/jpeg' });
    expect(existsSync(resolve('uploads-test', name))).toBe(false); // not on this server's disk

    const seen = await t.app.inject({ method: 'GET', url: '/files/' + name });
    expect(seen.statusCode).toBe(302);
    expect(seen.headers.location).toBe(`https://s3.test/trinize-files/uploads/${name}?expires=3600`);
    expect(seen.headers['cache-control']).toBe('private, max-age=300'); // well inside the link's hour
  });

  it('still serves files written before the switch, and nothing outside the folder', async () => {
    mkdirSync('uploads-test', { recursive: true });
    const name = randomUUID() + '.jpg';
    writeFileSync(resolve('uploads-test', name), jpeg);
    const old = await t.app.inject({ method: 'GET', url: '/files/' + name });
    expect(old.statusCode).toBe(200);
    expect(old.headers['content-type']).toBe('image/jpeg');
    expect(old.rawPayload).toEqual(jpeg);
    expect((await t.app.inject({ method: 'GET', url: '/files/..%2F.env' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/files/notes.txt' })).statusCode).toBe(404);
  });

  it('uses the bucket for the gallery: adding checks it, residents see it, deleting removes it', async () => {
    const up = await upload(jpeg, 'diwali.jpg', 'image/jpeg');
    const key = 'trinize-files/uploads/' + up.body.url.split('/').pop();
    const A = (m: 'POST' | 'DELETE', p: string, body?: unknown) => t.call(m, `/v1/admin/${t.associationId}/gallery${p}`, { token: admin, body });
    const album = (await A('POST', '', { title: 'Diwali evening', eventDate: '2026-11-08' })).body;
    expect((await A('POST', `/${album.id}/photos`, { photos: [up.body.url] })).body.count).toBe(1);
    // a photo that was never uploaded is refused
    expect((await A('POST', `/${album.id}/photos`, { photos: [`http://api.test/files/${randomUUID()}.jpg`] })).body.error.code).toBe('not_an_upload');
    const shown = (await t.call('GET', '/v1/gallery', { token: resident })).body as { photos: { path: string }[] }[];
    expect(shown.flatMap(a => a.photos.map(p => p.path))).toContain('/files/' + up.body.url.split('/').pop());
    expect((await A('DELETE', `/${album.id}`)).status).toBe(204);
    expect(s3.objects.has(key)).toBe(false);
  });

  it('accepts only this server’s own files as onboarding documents', async () => {
    const r = await t.call('POST', '/v1/ops/associations', { token: op, body: {
      name: 'Outside Link Residency', city: 'Bengaluru', plan: 'Starter', state: 'Trial', annualAmount: 0, plots: 10, renewsAt: new Date(Date.now() + 30 * 864e5).toISOString(),
      admin: { name: 'Asha', email: 'asha@outside.example' },
      documents: [{ kind: 'Agreement', name: 'Agreement', url: 'https://elsewhere.example/agreement.pdf' }],
    } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('not_uploaded');
  });
});
