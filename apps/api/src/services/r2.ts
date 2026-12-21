import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env, isR2Configured } from '../config/env.js';

let r2Client: S3Client | null = null;

function getR2Client(): S3Client {
  if (!isR2Configured || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
    throw new Error(
      'Cloudflare R2 credentials missing. Set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY in apps/api/.env.'
    );
  }
  if (!r2Client) {
    r2Client = new S3Client({
      region: 'auto',
      endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return r2Client;
}

export function buildR2Key(userId: string, studio: string, filename: string): string {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const stamp = Date.now();
  return `users/${userId}/${studio}/${stamp}-${safeName}`;
}

export async function createPresignedUploadUrl(params: {
  key: string;
  contentType: string;
  expiresInSeconds?: number;
}): Promise<{ uploadUrl: string; key: string; publicUrl: string | null }> {
  const client = getR2Client();
  const command = new PutObjectCommand({
    Bucket: env.R2_BUCKET,
    Key: params.key,
    ContentType: params.contentType,
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds ?? 900,
  });

  const publicUrl = env.R2_PUBLIC_BASE_URL
    ? `${env.R2_PUBLIC_BASE_URL.replace(/\/$/, '')}/${params.key}`
    : null;

  return { uploadUrl, key: params.key, publicUrl };
}

export async function createPresignedDownloadUrl(
  key: string,
  expiresInSeconds = 3600
): Promise<string> {
  const client = getR2Client();
  const command = new GetObjectCommand({
    Bucket: env.R2_BUCKET,
    Key: key,
  });
  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

export async function deleteR2Object(key: string): Promise<void> {
  if (!isR2Configured || !key) return;
  const client = getR2Client();
  await client.send(
    new DeleteObjectCommand({
      Bucket: env.R2_BUCKET,
      Key: key,
    })
  );
}

export async function headR2Object(
  key: string
): Promise<{ exists: boolean; contentLength: number; contentType?: string }> {
  if (!isR2Configured || !key) {
    return { exists: false, contentLength: 0 };
  }
  const client = getR2Client();
  try {
    const res = await client.send(
      new HeadObjectCommand({
        Bucket: env.R2_BUCKET,
        Key: key,
      })
    );
    return {
      exists: true,
      contentLength: Number(res.ContentLength ?? 0),
      contentType: res.ContentType,
    };
  } catch {
    return { exists: false, contentLength: 0 };
  }
}
