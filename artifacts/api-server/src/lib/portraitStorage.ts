import { randomUUID } from "node:crypto";
import { Storage, type File } from "@google-cloud/storage";
import { getPortraitObjectRelativePath } from "./portraitUrls";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";
const PORTRAIT_PREFIX = "companion-portraits";

const storage = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  const parts = path.replace(/^\/+/, "").split("/");
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    throw new Error("PRIVATE_OBJECT_DIR is invalid");
  }
  return {
    bucketName: parts[0],
    objectName: parts.slice(1).join("/"),
  };
}

function privateObjectDir(): string {
  const value = process.env.PRIVATE_OBJECT_DIR?.replace(/\/+$/, "");
  if (!value) {
    throw new Error("PRIVATE_OBJECT_DIR is not configured");
  }
  return value;
}

function portraitFile(relativePath: string): File {
  const normalized = relativePath.replace(/^\/+/, "");
  if (
    !normalized.startsWith(`${PORTRAIT_PREFIX}/`) ||
    normalized.includes("..")
  ) {
    throw new Error("Invalid portrait object path");
  }

  const { bucketName, objectName } = parseObjectPath(
    `${privateObjectDir()}/${normalized}`,
  );
  return storage.bucket(bucketName).file(objectName);
}

export async function saveCompanionPortrait(
  userId: number,
  bytes: Buffer,
  contentType: string,
): Promise<{ objectPath: string; file: File }> {
  const extension = contentType === "image/jpeg" ? "jpg" : "png";
  const relativePath = `${PORTRAIT_PREFIX}/${userId}/${randomUUID()}.${extension}`;
  const file = portraitFile(relativePath);

  await file.save(bytes, {
    resumable: false,
    contentType,
    metadata: {
      cacheControl: "public, max-age=31536000, immutable",
    },
  });

  return {
    objectPath: `/api/storage/objects/${relativePath}`,
    file,
  };
}

export function getCompanionPortraitFile(relativePath: string): File {
  return portraitFile(relativePath);
}

export async function deleteCompanionPortrait(
  storedPath: unknown,
  expectedUserId: number,
): Promise<void> {
  const relativePath = getPortraitObjectRelativePath(
    storedPath,
    expectedUserId,
  );
  if (!relativePath) return;
  await portraitFile(relativePath).delete({ ignoreNotFound: true });
}

export async function deleteAllCompanionPortraits(
  userId: number,
): Promise<void> {
  const { bucketName, objectName } = parseObjectPath(
    `${privateObjectDir()}/${PORTRAIT_PREFIX}/${userId}/`,
  );
  await storage.bucket(bucketName).deleteFiles({
    prefix: objectName,
    force: true,
  });
}

export async function companionPortraitExists(
  storedPath: unknown,
  expectedUserId: number,
): Promise<boolean> {
  const relativePath = getPortraitObjectRelativePath(
    storedPath,
    expectedUserId,
  );
  if (!relativePath) return false;
  const [exists] = await portraitFile(relativePath).exists();
  return exists;
}