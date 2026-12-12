import type { Response } from "express";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Reads an uploaded receipt ({ fileName, mimeType, data: base64 }) into database columns. */
export function readReceipt(body: unknown) {
  const { fileName, mimeType, data } = (body ?? {}) as Record<string, unknown>;

  if (typeof data !== "string" || !data || typeof mimeType !== "string") {
    return { status: 400, error: "Please choose a receipt file to upload" };
  }
  if (!MIME_TYPES.includes(mimeType)) {
    return { status: 400, error: "Receipt must be a JPG, PNG, WEBP image or a PDF" };
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length === 0) return { status: 400, error: "The receipt file is empty" };
  if (bytes.length > MAX_BYTES) return { status: 413, error: "Receipt must be 5 MB or smaller" };

  const safeName =
    typeof fileName === "string" && fileName.trim()
      ? fileName.trim().replace(/[^\w.\- ]/g, "_").slice(0, 120)
      : "receipt";

  return {
    receipt: {
      receiptData: bytes,
      receiptMimeType: mimeType,
      receiptFileName: safeName,
      receiptUploadedAt: new Date(),
    },
  };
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
  res.setHeader("Content-Type", row.receiptMimeType || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${row.receiptFileName || "receipt"}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(Buffer.from(row.receiptData));
}
