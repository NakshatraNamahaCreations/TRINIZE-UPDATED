import { z } from 'zod';

/**
 * Where uploaded files (photos, PDFs, videos) are kept. Read from the environment on its own so the main
 * settings file stays untouched.
 *
 *   STORAGE=local (default)  files go to UPLOAD_DIR on this server
 *   STORAGE=s3               files go to a private S3 bucket; /files/<name> answers with a link that expires
 *     S3_BUCKET              the bucket's name                                  (required)
 *     S3_REGION              e.g. ap-south-1                                    (required)
 *     S3_PREFIX              folder inside the bucket, default "uploads/"
 *     S3_LINK_SECONDS        how long a file link works, default 3600 (one hour)
 *     S3_ENDPOINT            only for an S3-compatible store (MinIO, LocalStack); leave unset for AWS
 *   VIDEO_MAX_MB             largest video a resident may attach to an issue, default 100 (either store)
 *   Credentials come from the standard AWS chain: AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY in the
 *   environment, a shared profile, or the role of the machine the server runs on. They are never read here.
 */
const Schema = z.object({
  STORAGE: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().trim().min(3).optional(),
  S3_REGION: z.string().trim().min(2).optional(),
  S3_PREFIX: z.string().trim().default('uploads/').transform(p => (p && !p.endsWith('/') ? p + '/' : p)),
  S3_LINK_SECONDS: z.coerce.number().int().min(60).max(7 * 24 * 3600).default(3600),
  S3_ENDPOINT: z.url().optional(),
  VIDEO_MAX_MB: z.coerce.number().int().min(1).max(500).default(100),
});

export type StorageSettings = z.infer<typeof Schema>;

export function storageSettings(env: NodeJS.ProcessEnv = process.env): StorageSettings {
  const blank = (v?: string) => (v === undefined || v.trim() === '' ? undefined : v);
  const s = Schema.parse({
    STORAGE: blank(env.STORAGE), S3_BUCKET: blank(env.S3_BUCKET), S3_REGION: blank(env.S3_REGION),
    S3_PREFIX: env.S3_PREFIX ?? undefined, S3_LINK_SECONDS: blank(env.S3_LINK_SECONDS), S3_ENDPOINT: blank(env.S3_ENDPOINT), VIDEO_MAX_MB: blank(env.VIDEO_MAX_MB),
  });
  // fail at start-up, not at the first upload
  if (s.STORAGE === 's3' && !(s.S3_BUCKET && s.S3_REGION)) throw new Error('STORAGE=s3 needs S3_BUCKET and S3_REGION');
  return s;
}
