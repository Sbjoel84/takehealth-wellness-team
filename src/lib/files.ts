import { serverBase } from "@/services/server";
import { ApiError, getToken } from "@/services/api";

/** What the server accepts for receipts and documents. */
export const FILE_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const MAX_BYTES = 5 * 1024 * 1024;

/** Why this file can't be uploaded, or null when it can. */
export const fileProblem = (file: File) => {
  if (!FILE_ACCEPT.split(",").includes(file.type)) return "Please choose a JPG, PNG, WEBP image or a PDF.";
  if (file.size > MAX_BYTES) return "The file must be 5 MB or smaller.";
  return null;
};

export const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function fetchFile(path: string) {
  const token = getToken();
  const res = await fetch(`${await serverBase()}${path}`, {
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new ApiError("Couldn't open the file. Please try again.", res.status);
  return URL.createObjectURL(await res.blob());
}

/** Show a private file in a new tab. A plain link can't, because the file needs a login. */
export async function openFile(path: string) {
  // Open the tab straight away so popup blockers allow it, then fill it in.
  const tab = window.open("", "_blank");
  try {
    const url = await fetchFile(path);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

export async function downloadFile(path: string, fileName: string) {
  const url = await fetchFile(path);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
