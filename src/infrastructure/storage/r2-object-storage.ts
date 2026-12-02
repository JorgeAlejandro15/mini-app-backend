import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { StoredObject, StorageUsage } from './object-storage.port';

const MAX_PAGES = 10_000;

export class R2ObjectStorage {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  async put(
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: Record<string, string>,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: metadata,
        StorageClass: 'STANDARD',
      }),
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      const body = result.Body as
        { transformToByteArray?: () => Promise<Uint8Array> } | undefined;
      const bytes = body?.transformToByteArray
        ? await body.transformToByteArray()
        : undefined;
      return {
        body: Buffer.from(bytes ?? []),
        contentType: result.ContentType,
        metadata: result.Metadata ? { ...result.Metadata } : undefined,
      };
    } catch (error) {
      if (this.isMissing(error)) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async usage(prefix?: string): Promise<StorageUsage> {
    let bytes = 0;
    let objectCount = 0;
    let continuationToken: string | undefined;
    let pages = 0;

    do {
      const result = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          MaxKeys: 1000,
          ContinuationToken: continuationToken,
          ...(prefix !== undefined ? { Prefix: prefix } : {}),
        }),
      );
      if (result.IsTruncated && !result.NextContinuationToken) {
        throw new Error(
          'storage.usage: paginated ListObjectsV2 truncated without continuation token',
        );
      }
      for (const item of result.Contents ?? []) {
        const size = item.Size;
        if (!Number.isInteger(size) || (size as number) < 0) {
          throw new Error('storage.usage: object without valid size');
        }
        bytes += size as number;
        objectCount += 1;
      }
      continuationToken = result.NextContinuationToken;
      pages += 1;
      if (pages > MAX_PAGES) {
        throw new Error('storage.usage: too many ListObjectsV2 pages');
      }
    } while (continuationToken);

    return { objectCount, bytes };
  }

  async ping(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  close(): Promise<void> {
    this.client.destroy();
    return Promise.resolve();
  }

  private isMissing(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const err = error as {
      name?: string;
      $metadata?: { httpStatusCode?: number };
    };
    return (
      err.name === 'NoSuchKey' ||
      err.name === 'NotFound' ||
      err.$metadata?.httpStatusCode === 404
    );
  }
}
