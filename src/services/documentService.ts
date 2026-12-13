import { apiRequest } from "./api";
import { downloadFile, fileToBase64, openFile } from "@/lib/files";

export const DOCUMENT_TYPES: Record<string, string> = {
  MEDICAL_RECORD: "Medical record",
  LAB_RESULT: "Lab result",
  PRESCRIPTION: "Prescription",
  ID_VERIFICATION: "ID verification",
  INSURANCE_DOC: "Insurance document",
  CONSENT_FORM: "Consent form",
  PHOTO: "Photo",
  OTHER: "Other",
};

export interface ClientDocument {
  id: string;
  patientId: string | null;
  title: string;
  type: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedByClient: boolean;
  sharedWithClient: boolean;
  verifiedAt: string | null;
  createdAt: string;
  patient?: { id: string; firstName: string; lastName: string; email: string | null } | null;
}

export interface DocumentPage {
  data: ClientDocument[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  totals: { all: number; pending: number; verified: number; medical: number };
}

interface Upload {
  title: string;
  type: string;
  file: File;
}

const uploadBody = async ({ file, ...rest }: Upload) => ({
  ...rest,
  fileName: file.name,
  mimeType: file.type,
  data: await fileToBase64(file),
});

const files = (base: string) => ({
  open: (doc: ClientDocument) => openFile(`${base}/${doc.id}/file`),
  download: (doc: ClientDocument) => downloadFile(`${base}/${doc.id}/file`, doc.fileName),
  remove: (id: string) => apiRequest(`${base}/${id}`, "DELETE"),
});

/** For staff: every client's documents. */
export const documentService = {
  ...files("/api/documents"),
  list(params: { page: number; patientId?: string; type?: string; status?: string; search?: string }) {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) q.set(key, String(value));
    return apiRequest<DocumentPage>(`/api/documents?${q}`);
  },
  async upload(upload: Upload & { patientId: string | null; sharedWithClient: boolean }) {
    return apiRequest<ClientDocument>("/api/documents", "POST", await uploadBody(upload));
  },
  update: (id: string, change: { verified?: boolean; sharedWithClient?: boolean }) =>
    apiRequest<ClientDocument>(`/api/documents/${id}`, "PATCH", change),
};

/** For a signed-in client: their own documents. */
export const myDocumentService = {
  ...files("/api/me/documents"),
  list: () => apiRequest<{ data: ClientDocument[] }>("/api/me/documents"),
  async upload(upload: Upload) {
    return apiRequest<ClientDocument>("/api/me/documents", "POST", await uploadBody(upload));
  },
};

export default documentService;
