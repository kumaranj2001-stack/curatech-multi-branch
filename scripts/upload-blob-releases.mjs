/**
 * Upload compiled desktop & mobile installer binaries to Vercel Blob Store.
 * Reads credentials strictly server-side from getSealedVercelBlobCredentials()
 * (CI environment secrets or gitignored .env) and never logs secret tokens or Store IDs.
 *
 * Usage: node scripts/upload-blob-releases.mjs [artifactsDir=all-releases]
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getSealedVercelBlobCredentials, config } from "../server/config.mjs";

const MIME_BY_EXT = {
  ".exe": "application/vnd.microsoft.portable-executable",
  ".msi": "application/x-msi",
  ".dmg": "application/x-apple-diskimage",
  ".deb": "application/vnd.debian.binary-package",
  ".rpm": "application/x-rpm",
  ".apk": "application/vnd.android.package-archive",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const ALLOWED_EXTS = new Set(Object.keys(MIME_BY_EXT));

function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

async function putWithStoreAccess(putFn, pathname, bodyOrFactory, options) {
  const preferred = (process.env.BLOB_ACCESS || "").trim().toLowerCase() === "public" ? "public" : "private";
  const alternate = preferred === "private" ? "public" : "private";
  try {
    const body = typeof bodyOrFactory === "function" ? bodyOrFactory() : bodyOrFactory;
    const res = await putFn(pathname, body, { ...options, access: preferred });
    return { res, access: preferred };
  } catch (err) {
    const msg = String(err?.message || "");
    const isStoreAccessMismatch =
      err?.name === "BlobAccessError" ||
      /\b(private store|public store|must use (?:public|private) access)\b/i.test(msg);
    if (isStoreAccessMismatch) {
      const body = typeof bodyOrFactory === "function" ? bodyOrFactory() : bodyOrFactory;
      const res = await putFn(pathname, body, { ...options, access: alternate });
      return { res, access: alternate };
    }
    throw err;
  }
}

async function main() {
  const sourceDir = path.resolve(process.cwd(), process.argv[2] || "all-releases");
  const { token } = getSealedVercelBlobCredentials();

  if (!token || !config.vercelBlob?.isConfigured) {
    console.error("[Blob Upload] BLOB_READ_WRITE_TOKEN is not configured. Configure it in GitHub Actions Secrets or .env.");
    process.exit(1);
  }

  if (!fs.existsSync(sourceDir)) {
    console.error(`[Blob Upload] Artifacts directory not found: ${sourceDir}`);
    process.exit(1);
  }

  let blobSdk;
  try {
    blobSdk = await import("@vercel/blob");
  } catch (err) {
    console.error("[Blob Upload] Missing @vercel/blob dependency. Run `npm install --no-save @vercel/blob` first.", err?.message || err);
    process.exit(1);
  }

  const { put } = blobSdk;
  const entries = fs.readdirSync(sourceDir);
  const files = entries.filter((name) => {
    const full = path.join(sourceDir, name);
    const ext = path.extname(name).toLowerCase();
    return fs.statSync(full).isFile() && ALLOWED_EXTS.has(ext) && name !== "manifest.json";
  });

  if (files.length === 0) {
    console.error(`[Blob Upload] No compiled installers found in ${sourceDir}`);
    process.exit(1);
  }

  let storeAccess = "private";
  const uploadedArtifacts = [];
  for (const filename of files) {
    const fullPath = path.join(sourceDir, filename);
    const stat = fs.statSync(fullPath);
    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || "application/octet-stream";
    const sha256 = await computeSha256(fullPath);
    const pathname = `releases/${filename}`;

    // Use stream + multipart for large compiled desktop/Android binaries
    const { res, access } = await putWithStoreAccess(
      put,
      pathname,
      () => fs.createReadStream(fullPath),
      {
        token,
        contentType,
        addRandomSuffix: false,
        allowOverwrite: true,
        multipart: stat.size > 10 * 1024 * 1024,
      }
    );
    storeAccess = access;

    uploadedArtifacts.push({
      filename,
      pathname: res.pathname || pathname,
      url: res.downloadUrl || res.url,
      size: stat.size,
      sha256,
      contentType,
      access,
    });

    console.log(`[Blob Upload] Uploaded ${pathname} (${(stat.size / (1024 * 1024)).toFixed(2)} MB, ${access})`);
  }

  const manifest = {
    appName: "CuraTech Pharmacy Native Suite",
    version: process.env.RELEASE_VERSION || "1.0.0",
    generatedAt: new Date().toISOString(),
    access: storeAccess,
    store: config.vercelBlob.maskedStoreId,
    artifacts: uploadedArtifacts,
  };

  const manifestJson = JSON.stringify(manifest, null, 2);
  await putWithStoreAccess(put, "releases/manifest.json", manifestJson, {
    token,
    contentType: "application/json; charset=utf-8",
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  console.log(`[Blob Upload] Published releases/manifest.json (${uploadedArtifacts.length} artifacts verified)`);
}

main().catch((err) => {
  console.error("[Blob Upload] Fatal upload error:", err?.message || err);
  process.exit(1);
});
