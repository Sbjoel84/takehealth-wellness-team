import { useCallback, useEffect, useState } from "react";
import { Download, Eye, FileText, Trash2, Upload } from "lucide-react";
import { DocumentUploadDialog } from "@/components/DocumentUploadDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { fileSize } from "@/lib/files";
import { ApiError } from "@/services/api";
import { DOCUMENT_TYPES, myDocumentService, type ClientDocument } from "@/services/documentService";

const problem = (err: unknown) =>
  err instanceof ApiError ? err.message : "That didn't work. Please try again.";

/** The client's own uploads, and what the team has shared with them. */
export function ClientDocuments({ approved }: { approved: boolean }) {
  const { toast } = useToast();
  const [docs, setDocs] = useState<ClientDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    try {
      setDocs((await myDocumentService.list()).data);
      setError(null);
    } catch (err) {
      setError(problem(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (err) {
      toast({ title: problem(err), variant: "destructive" });
    }
  };

  const remove = (doc: ClientDocument) => {
    if (!window.confirm(`Delete "${doc.title}"?`)) return;
    run(async () => {
      await myDocumentService.remove(doc.id);
      await load();
    });
  };

  return (
    <Card className="md:col-span-2">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-lg">
          <FileText className="h-5 w-5 text-primary" />
          My documents
        </CardTitle>
        {approved && (
          <Button size="sm" variant="outline" onClick={() => setUploading(true)}>
            <Upload className="mr-2 h-4 w-4" />
            Upload
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {docs?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {approved
              ? "Nothing here yet. You can upload test results, prescriptions or ID for your team."
              : "You can add documents once your registration is approved."}
          </p>
        )}
        <ul className="divide-y">
          {docs?.map((doc) => (
            <li key={doc.id} className="flex items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{doc.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {DOCUMENT_TYPES[doc.type] ?? doc.type} · {fileSize(doc.size)} ·{" "}
                  {new Date(doc.createdAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}
                </p>
                <Badge variant="outline" className="mt-1">
                  {!doc.uploadedByClient ? "From your team" : doc.verifiedAt ? "Accepted" : "Being checked"}
                </Badge>
              </div>
              <Button size="icon" variant="ghost" aria-label={`Open ${doc.title}`} onClick={() => run(() => myDocumentService.open(doc))}>
                <Eye className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="ghost" aria-label={`Download ${doc.title}`} onClick={() => run(() => myDocumentService.download(doc))}>
                <Download className="h-4 w-4" />
              </Button>
              {doc.uploadedByClient && !doc.verifiedAt && (
                <Button size="icon" variant="ghost" aria-label={`Delete ${doc.title}`} onClick={() => remove(doc)}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
      {uploading && (
        <DocumentUploadDialog
          onClose={() => setUploading(false)}
          onUpload={async (upload) => {
            await myDocumentService.upload(upload);
            toast({ title: "Document uploaded", description: "Your team will check it." });
            setUploading(false);
            load();
          }}
        />
      )}
    </Card>
  );
}
