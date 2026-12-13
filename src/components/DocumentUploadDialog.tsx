import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FILE_ACCEPT, fileProblem } from "@/lib/files";
import { ApiError } from "@/services/api";
import { DOCUMENT_TYPES } from "@/services/documentService";

interface Props {
  onClose: () => void;
  onUpload: (upload: { title: string; type: string; file: File }) => Promise<unknown>;
  /** Extra questions, shown above the file. */
  children?: ReactNode;
}

/** Mount it to open it, so that every upload starts with an empty form. */
export function DocumentUploadDialog({ onClose, onUpload, children }: Props) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState("OTHER");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return setError("Please choose a file.");
    const reason = fileProblem(file);
    if (reason) return setError(reason);
    setBusy(true);
    setError(null);
    try {
      await onUpload({ title: title.trim(), type, file });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The upload didn't work. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Upload document</DialogTitle>
          <DialogDescription>A photo (JPG, PNG, WEBP) or PDF, up to 5 MB.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="doc-title">Title</Label>
            <Input id="doc-title" required maxLength={200} placeholder="e.g. Blood test results" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="doc-type">Type</Label>
            <select
              id="doc-type"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {Object.entries(DOCUMENT_TYPES).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          {children}
          <div className="space-y-2">
            <Label htmlFor="doc-file">File</Label>
            <Input
              id="doc-file"
              type="file"
              accept={FILE_ACCEPT}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError(null);
              }}
            />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {busy ? "Uploading…" : "Upload"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
