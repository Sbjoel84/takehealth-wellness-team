import type { Response } from "express";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Checks an uploaded file ({ fileName, mimeType, data: base64 }). `label` names it in errors. */
export function readFile(body: unknown, label: "receipt" | "document") {
  const { fileName, mimeType, data } = (body ?? {}) as Record<string, unknown>;
  const Label = label[0].toUpperCase() + label.slice(1);

  if (typeof data !== "string" || !data || typeof mimeType !== "string") {
    return { status: 400, error: `Please choose a ${label} file to upload` };
  }
  if (!MIME_TYPES.includes(mimeType)) {
    return { status: 400, error: `${Label} must be a JPG, PNG, WEBP image or a PDF` };
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length === 0) return { status: 400, error: `The ${label} file is empty` };
  if (bytes.length > MAX_BYTES) return { status: 413, error: `${Label} must be 5 MB or smaller` };

  const safeName =
    typeof fileName === "string" && fileName.trim()
      ? fileName.trim().replace(/[^\w.\- ]/g, "_").slice(0, 120)
      : label;

  return { file: { data: bytes, mimeType, fileName: safeName, size: bytes.length } };
}

/** Reads an uploaded receipt into database columns. */
export function readReceipt(body: unknown) {
  const upload = readFile(body, "receipt");
  if (!upload.file) return { status: upload.status, error: upload.error };
  return {
    receipt: {
      receiptData: upload.file.data,
      receiptMimeType: upload.file.mimeType,
      receiptFileName: upload.file.fileName,
      receiptUploadedAt: new Date(),
    },
  };
}

export function sendFile(
  res: Response,
  file: { data: Uint8Array; mimeType: string; fileName: string },
) {
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Disposition", `inline; filename="${file.fileName}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Private records must not linger in shared caches.
  res.setHeader("Cache-Control", "private, no-store");
  res.send(Buffer.from(file.data));
}

export function sendReceipt(
  res: Response,
  row: {
    receiptData: Uint8Array | null;
    receiptMimeType: string | null;
    receiptFileName: string | null;
  } | null,
) {
  if (!row?.receiptData) {
    res.status(404).json({ message: "No receipt has been uploaded" });
    return;
  }
  sendFile(res, {
    data: row.receiptData,
    mimeType: row.receiptMimeType || "application/octet-stream",
    fileName: row.receiptFileName || "receipt",
  });
}
