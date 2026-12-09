/**
 * Copies files already uploaded to this server (UPLOAD_DIR) into the S3 bucket, so the server can stop
 * keeping them on disk. Safe to run more than once: a file already in the bucket is skipped.
 * It never deletes anything here; once the copy is checked, the folder can be removed by hand.
 *
 *   npm run uploads:to-s3            list what would be copied, change nothing
 *   npm run uploads:to-s3 -- --go    copy
 *
 * Needs STORAGE=s3, S3_BUCKET, S3_REGION and AWS credentials in .env (see .env.example).
 */
import { readdir, readFile } from 'node:fs/promises';
import { FILE_NAME, S3Storage, storageFrom } from '../src/lib/storage.js';

const go = process.argv.includes('--go');
const dir = process.env.UPLOAD_DIR || 'uploads';
const store = storageFrom({ UPLOAD_DIR: dir });
if (!(store instanceof S3Storage)) {
  console.error('STORAGE is not s3 in .env, so there is nowhere to copy to. Set STORAGE=s3, S3_BUCKET and S3_REGION first.');
  process.exit(1);
}

const names = (await readdir(store.local.dir).catch(() => [] as string[])).filter(n => FILE_NAME.test(n)).sort();
let copied = 0, there = 0, failed = 0;
for (const name of names) {
  try {
    if (await store.inBucket(name)) { there++; continue; }
    if (go) await store.put(name, await readFile(`${store.local.dir}/${name}`));
    copied++;
    console.log(`${go ? 'copied' : 'would copy'}  ${name}`);
  } catch (e) {
    failed++;
    console.error(`failed  ${name}: ${(e as Error).message}`);
  }
}
console.log(`\n${names.length} files in ${store.local.dir}: ${copied} ${go ? 'copied' : 'to copy'}, ${there} already in s3://${store.bucket}/${store.prefix}, ${failed} failed.`);
if (!go && copied) console.log('Nothing was changed. Run again with --go to copy.');
process.exit(failed ? 1 : 0);
