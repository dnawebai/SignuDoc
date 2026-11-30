import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { readEnv, type EnvSource } from "../../utils/env.ts";
import { assertServiceConfig } from "../service-config.ts";
import { normalizeStorageKey, StorageObjectNotFoundError, type StorageService } from "./types.ts";

const keys = ["IQUASH_NEON_STORAGE_ENDPOINT", "IQUASH_NEON_STORAGE_REGION", "IQUASH_NEON_STORAGE_BUCKET", "IQUASH_NEON_STORAGE_ACCESS_KEY_ID", "IQUASH_NEON_STORAGE_SECRET_ACCESS_KEY"] as const;
function httpStatus(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
}

// Server-only S3-compatible private bucket. Never publish object URLs or credentials.
// Keep the existing application-level authorization and conditional-write semantics.
export function createNeonStorageService({ env = process.env, client }: { env?: EnvSource; client?: S3Client } = {}): StorageService {
  assertServiceConfig("neon storage", keys, env);
  const endpoint = new URL(readEnv(env, keys[0])!);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.port || endpoint.search || endpoint.hash || endpoint.pathname !== "/" || !/^br-[a-z0-9-]+\.storage\.[a-z0-9-]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(endpoint.hostname)) {
    throw new Error("Invalid Neon storage endpoint.");
  }
  const region = readEnv(env, keys[1])!;
  const bucketName = readEnv(env, keys[2])!;
  if (!/^[a-z0-9-]{3,63}$/.test(bucketName) || !/^[a-z]{2}-[a-z]+-[0-9]+$/.test(region)) {
    throw new Error("Invalid Neon storage configuration.");
  }
  const s3 = client ?? new S3Client({
    endpoint: endpoint.origin,
    region,
    forcePathStyle: true,
    credentials: { accessKeyId: readEnv(env, keys[3])!, secretAccessKey: readEnv(env, keys[4])! },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  function ref(key: string) { return { Bucket: bucketName, Key: normalizeStorageKey(key) }; }
  async function read(key: string) {
    const target = ref(key);
    try {
      const result = await s3.send(new GetObjectCommand(target));
      if (!result.Body) throw new StorageObjectNotFoundError(target.Key);
      return { result, key: target.Key, body: result.Body };
    } catch (error) {
      if (httpStatus(error) === 404) throw new StorageObjectNotFoundError(target.Key);
      throw error;
    }
  }
  return {
    async deleteObject(key) {
      await s3.send(new DeleteObjectCommand(ref(key)));
    },
    async getObject(key) {
      const { result, key: normalized, body } = await read(key);
      const bytes = await body.transformToByteArray();
      return { bucketName, key: normalized, body: bytes, contentLength: bytes.byteLength, contentType: result.ContentType, etag: result.ETag };
    },
    async getObjectStream(key) {
      const { result, key: normalized, body } = await read(key);
      return { bucketName, key: normalized, stream: body.transformToWebStream() as ReadableStream<Uint8Array>, contentLength: result.ContentLength, contentType: result.ContentType };
    },
    async headObject(key) {
      const target = ref(key);
      try {
        const result = await s3.send(new HeadObjectCommand(target));
        return { bucketName, key: target.Key, exists: true, contentLength: result.ContentLength, contentType: result.ContentType, etag: result.ETag };
      } catch (error) {
        if (httpStatus(error) === 404) return { bucketName, key: target.Key, exists: false };
        throw error;
      }
    },
    async putObject(input) {
      const target = ref(input.key);
      try {
        await s3.send(new PutObjectCommand({ ...target, Body: input.body, ContentType: input.contentType, ...(input.keepExisting ? { IfNoneMatch: "*" } : {}) }));
      } catch (error) {
        // Only a confirmed conditional precondition failure means another writer won.
        if (!input.keepExisting || httpStatus(error) !== 412) throw error;
      }
      return { bucketName, key: target.Key };
    },
  };
}
