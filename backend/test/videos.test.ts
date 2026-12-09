import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO } from '../src/db/seed.js';
import { LocalStorage, S3Storage } from '../src/lib/storage.js';
import { videoKind } from '../src/routes/uploads.js';
import { testApp } from './helpers.js';

/* Videos on issues: the upload route, where its address is accepted, and where it is refused. */

/** the first bytes of a phone video: an `ftyp` box naming the format, then anything */
const clip = (brand: string, bytes = 2048) => {
  const b = Buffer.alloc(bytes, 7);
  b.writeUInt32BE(24, 0); b.write('ftyp', 4, 'latin1'); b.write(brand, 8, 'latin1');
  return b;
};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const MB = 1024 * 1024;

it('tells a phone video by its first bytes, and a HEIC photo is not one', () => {
  expect(videoKind(clip('mp42'))).toBe('mp4');
  expect(videoKind(clip('isom'))).toBe('mp4');
  expect(videoKind(clip('3gp4'))).toBe('mp4');
  expect(videoKind(clip('qt  '))).toBe('mov');
  expect(videoKind(clip('heic'))).toBeNull();
  expect(videoKind(jpeg)).toBeNull();
  expect(videoKind(Buffer.from('ftyp'))).toBeNull();
});

class FakeS3 {
  objects = new Map<string, { bytes: number; type?: string }>();
  async send(cmd: { constructor: { name: string }; input: { Key: string; Body?: unknown; ContentLength?: number; ContentType?: string } }): Promise<never> {
    if (cmd.constructor.name !== 'PutObjectCommand') throw Object.assign(new Error('nope'), { name: 'NotFound' });
    // read the stream to the end, as S3 would, and count it
    let n = 0;
    for await (const chunk of cmd.input.Body as AsyncIterable<Buffer>) n += chunk.length;
    expect(n).toBe(cmd.input.ContentLength);
    this.objects.set(cmd.input.Key, { bytes: n, type: cmd.input.ContentType });
    return {} as never;
  }
}

const multipart = (bytes: Buffer, filename: string, type: string) => {
  const b = '----trinize' + Math.random().toString(16).slice(2);
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${b}` },
    payload: Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`), bytes, Buffer.from(`\r\n--${b}--\r\n`)]),
  };
};
const leftovers = () => readdirSync('uploads-test').filter(n => n.endsWith('.part'));

describe('videos kept in a private bucket', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  const s3 = new FakeS3();
  let resident: string;
  beforeAll(async () => {
    process.env.VIDEO_MAX_MB = '10';
    t = await testApp({ storage: c => new S3Storage(s3, 'trinize-files', 'uploads/', 3600, new LocalStorage(resolve(c.UPLOAD_DIR)), async () => 'https://s3.test/x') });
    resident = (await t.signIn(DEMO.residentPhone)).accessToken;
  });
  afterAll(async () => { delete process.env.VIDEO_MAX_MB; await t.close(); });

  const send = async (url: string, bytes: Buffer, filename: string, type: string, token = resident) => {
    const m = multipart(bytes, filename, type);
    const r = await t.app.inject({ method: 'POST', url, headers: { authorization: 'Bearer ' + token, ...m.headers }, payload: m.payload });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };

  it('takes a clip bigger than a photo may be, streams it to the bucket, and leaves nothing on this server', async () => {
    const r = await send('/v1/uploads/video', clip('mp42', 9 * MB), 'VID_2026.mp4', 'video/mp4');
    expect(r.status).toBe(201);
    expect(r.body.url).toMatch(/^http:\/\/api\.test\/files\/[0-9a-f-]{36}\.mp4$/);
    expect(r.body.bytes).toBe(9 * MB);
    const name = r.body.url.split('/').pop();
    expect(s3.objects.get('uploads/' + name)).toEqual({ bytes: 9 * MB, type: 'video/mp4' });
    expect(existsSync(resolve('uploads-test', name))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('keeps an iPhone clip as .mov, and refuses what is too big or not a video', async () => {
    const mov = await send('/v1/uploads/video', clip('qt  '), 'IMG_0001.MOV', 'video/quicktime');
    expect(mov.status).toBe(201);
    expect(s3.objects.get('uploads/' + mov.body.url.split('/').pop())?.type).toBe('video/quicktime');

    const before = s3.objects.size;
    const big = await send('/v1/uploads/video', clip('mp42', 11 * MB), 'long.mp4', 'video/mp4');
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('too_big');
    const photo = await send('/v1/uploads/video', jpeg, 'fake.mp4', 'video/mp4');
    expect(photo.body.error.code).toBe('not_a_video');
    expect((await send('/v1/uploads/video', clip('heic'), 'x.mp4', 'video/mp4')).body.error.code).toBe('not_a_video');
    expect(s3.objects.size).toBe(before);
    expect(leftovers()).toEqual([]);
    // the photo route still takes photos only
    expect((await send('/v1/uploads', clip('mp42'), 'v.mp4', 'video/mp4')).body.error.code).toBe('not_an_image');
    // and only someone signed in may upload
    expect((await send('/v1/uploads/video', clip('mp42'), 'v.mp4', 'video/mp4', 'nope')).status).toBe(401);
  });

  it('puts the video on the resident’s issue and on a follow-up, and nowhere a photo or file is asked for', async () => {
    const video = (await send('/v1/uploads/video', clip('mp42'), 'leak.mp4', 'video/mp4')).body.url as string;
    const photo = (await send('/v1/uploads', jpeg, 'p.jpg', 'image/jpeg')).body.url as string;

    const made = await t.call('POST', '/v1/issues', { token: resident, body: { title: 'Water leaking under the sink', category: 'Plumbing', location: 'Kitchen', priority: 'Medium', via: 'form', videoUrl: video } });
    expect(made.status).toBe(201);
    expect(made.body.updates).toEqual([expect.objectContaining({ photoUrl: null, videoUrl: video })]);

    const later = await t.call('POST', `/v1/issues/${made.body.ref}/updates`, { token: resident, body: { videoUrl: video } });
    expect(later.status).toBe(201);
    expect(later.body.updates.at(-1)).toMatchObject({ text: '', videoUrl: video });

    const common = await t.call('POST', '/v1/issues/common', { token: resident, body: { title: 'Lift stops between floors', category: 'Lifts', asset: 'Lift', priority: 'High', videoUrl: video } });
    expect(common.status).toBe(201);
    expect(common.body.updates[0].videoUrl).toBe(video);

    // a video is not a photo, and a photo is not a video
    expect((await t.call('POST', `/v1/issues/${made.body.ref}/updates`, { token: resident, body: { photoUrl: video } })).status).toBe(400);
    expect((await t.call('POST', `/v1/issues/${made.body.ref}/updates`, { token: resident, body: { videoUrl: photo } })).status).toBe(400);
    expect((await t.call('POST', `/v1/issues/${made.body.ref}/updates`, { token: resident, body: { videoUrl: 'https://elsewhere.example/a.mp4' } })).status).toBe(400);
    // messages take photos and PDFs, not videos
    expect((await t.call('POST', `/v1/issues/${made.body.ref}/messages`, { token: resident, body: { attachmentUrl: video } })).body.error.code).toBe('invalid_file');
  });
});

describe('videos kept on this server', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => { t = await testApp(); });
  afterAll(() => t.close());

  it('moves the clip into the uploads folder and plays it from any point', async () => {
    const resident = (await t.signIn(DEMO.residentPhone)).accessToken;
    const m = multipart(clip('mp42', 64 * 1024), 'v.mp4', 'video/mp4');
    const up = await t.app.inject({ method: 'POST', url: '/v1/uploads/video', headers: { authorization: 'Bearer ' + resident, ...m.headers }, payload: m.payload });
    expect(up.statusCode).toBe(201);
    const name = JSON.parse(up.body).url.split('/').pop();
    expect(existsSync(resolve('uploads-test', name))).toBe(true);
    expect(leftovers()).toEqual([]);
    // video players ask for pieces of the file
    const part = await t.app.inject({ method: 'GET', url: '/files/' + name, headers: { range: 'bytes=0-99' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-type']).toBe('video/mp4');
    expect(part.rawPayload.length).toBe(100);
  });
});
