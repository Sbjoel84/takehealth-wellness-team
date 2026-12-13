import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle, CheckCircle2, Download, Eye, FileText, Loader2, MoreVertical, RefreshCw, Trash2, Upload, X,
} from "lucide-react";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { DocumentUploadDialog } from "@/components/DocumentUploadDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { fileSize } from "@/lib/files";
import { ApiError } from "@/services/api";
import { DOCUMENT_TYPES, documentService, type ClientDocument, type DocumentPage } from "@/services/documentService";

const problem = (err: unknown) =>
  err instanceof ApiError ? err.message : "That didn't work. Please try again.";
const clientName = (doc: ClientDocument) =>
  doc.patient ? `${doc.patient.firstName} ${doc.patient.lastName}`.trim() : "Not linked to a client";
const selectClass = "h-10 rounded-md border border-input bg-background px-3 text-sm";

const Documents = () => {
  const { toast } = useToast();
  // The Clients page links here with one client chosen.
  const [params, setParams] = useSearchParams();
  const patientId = params.get("client") ?? "";
  const patientName = params.get("name") ?? "this client";

  const [result, setResult] = useState<DocumentPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");

  const [uploading, setUploading] = useState(false);
  const [client, setClient] = useState<PickedClient | null>(null);
  const [share, setShare] = useState(false);
  const [deleting, setDeleting] = useState<ClientDocument | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await documentService.list({ page, type, status, search, patientId }));
    } catch (err) {
      setError(problem(err));
    } finally {
      setLoading(false);
    }
  }, [page, type, status, search, patientId]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (action: () => Promise<unknown>, done?: string) => {
    try {
      await action();
      if (done) {
        toast({ title: done });
        load();
      }
    } catch (err) {
      toast({ title: problem(err), variant: "destructive" });
    }
  };

  const startUpload = () => {
    setClient(patientId ? { id: patientId, name: patientName } : null);
    setShare(false);
    setUploading(true);
  };

  const totals = result?.totals;
  const docs = result?.data ?? [];

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-bold lg:text-3xl">Documents</h1>
          <p className="mt-1 text-muted-foreground">Files about your clients, from your team and from clients themselves.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button onClick={startUpload}>
            <Upload className="mr-2 h-4 w-4" />
            Upload document
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {([
          ["All documents", totals?.all],
          ["To check", totals?.pending],
          ["Checked", totals?.verified],
          ["Medical records", totals?.medical],
        ] as const).map(([label, value]) => (
          <Card key={label}>
            <CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="text-2xl font-bold">{value ?? "–"}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-col gap-3 md:flex-row">
            <form
              className="flex flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setSearch(searchText.trim());
              }}
            >
              <Input aria-label="Search documents" placeholder="Search by title or client" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
              <Button type="submit" variant="outline">Search</Button>
            </form>
            <select aria-label="Document type" className={selectClass} value={type} onChange={(e) => { setPage(1); setType(e.target.value); }}>
              <option value="">All types</option>
              {Object.entries(DOCUMENT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <select aria-label="Status" className={selectClass} value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
              <option value="">All statuses</option>
              <option value="pending">To check</option>
              <option value="verified">Checked</option>
            </select>
          </div>

          {patientId && (
            <Badge variant="secondary" className="gap-2 py-1 text-sm">
              Only {patientName}
              <button type="button" aria-label="Show all clients" onClick={() => { setPage(1); setParams({}); }}>
                <X className="h-3.5 w-3.5" />
              </button>
            </Badge>
          )}

          {loading && !result ? (
            <Loader2 className="mx-auto my-12 h-8 w-8 animate-spin text-muted-foreground" />
          ) : docs.length === 0 ? (
            !error && (
              <div className="py-12 text-center text-muted-foreground">
                <FileText className="mx-auto mb-3 h-10 w-10 opacity-40" />
                {totals?.all ? "No documents match." : "No documents yet. Upload the first one."}
              </div>
            )
          ) : (
            <ul className="divide-y">
              {docs.map((doc) => (
                <li key={doc.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{doc.title}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {clientName(doc)} · {DOCUMENT_TYPES[doc.type] ?? doc.type} · {fileSize(doc.size)} ·{" "}
                      {new Date(doc.createdAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {doc.uploadedByClient && <Badge variant="outline">From the client</Badge>}
                      {doc.sharedWithClient && <Badge variant="outline">Shared with the client</Badge>}
                      {!doc.verifiedAt && <Badge className="bg-yellow-100 text-yellow-800 hover:bg-yellow-100">To check</Badge>}
                    </div>
                  </div>
                  {!doc.verifiedAt && (
                    <Button size="sm" variant="outline" className="hidden sm:inline-flex" onClick={() => run(() => documentService.update(doc.id, { verified: true }), "Marked as checked")}>
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                      Mark as checked
                    </Button>
                  )}
                  <Button size="icon" variant="ghost" aria-label={`Open ${doc.title}`} onClick={() => run(() => documentService.open(doc))}>
                    <Eye className="h-4 w-4" />
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" variant="ghost" aria-label={`More actions for ${doc.title}`}>
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => run(() => documentService.download(doc))}>
                        <Download className="mr-2 h-4 w-4" />
                        Download
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          run(
                            () => documentService.update(doc.id, { verified: !doc.verifiedAt }),
                            doc.verifiedAt ? "Marked as not checked" : "Marked as checked"
                          )
                        }
                      >
                        <CheckCircle2 className="mr-2 h-4 w-4" />
                        {doc.verifiedAt ? "Mark as not checked" : "Mark as checked"}
                      </DropdownMenuItem>
                      {doc.patientId && !doc.uploadedByClient && (
                        <DropdownMenuItem
                          onClick={() =>
                            run(
                              () => documentService.update(doc.id, { sharedWithClient: !doc.sharedWithClient }),
                              doc.sharedWithClient ? "The client can no longer see it" : "Shared with the client"
                            )
                          }
                        >
                          <Eye className="mr-2 h-4 w-4" />
                          {doc.sharedWithClient ? "Stop sharing" : "Share with the client"}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(doc)}>
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}

          {result && result.meta.totalPages > 1 && (
            <div className="flex items-center justify-center gap-3">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {page} of {result.meta.totalPages}</span>
              <Button variant="outline" size="sm" disabled={page >= result.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </CardContent>
      </Card>

      {uploading && (
        <DocumentUploadDialog
          onClose={() => setUploading(false)}
          onUpload={async (upload) => {
            await documentService.upload({ ...upload, patientId: client?.id ?? null, sharedWithClient: share && !!client });
            toast({ title: "Document uploaded" });
            setUploading(false);
            load();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="doc-client">Client (optional)</Label>
            <ClientPicker id="doc-client" value={client} onChange={setClient} />
          </div>
          {client && (
            <div className="flex items-center gap-2">
              <Checkbox id="doc-share" checked={share} onCheckedChange={(checked) => setShare(checked === true)} />
              <Label htmlFor="doc-share">Let the client see this document</Label>
            </div>
          )}
        </DocumentUploadDialog>
      )}

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this document?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleting?.title}" will be deleted permanently{deleting?.uploadedByClient ? ", and the client will lose it too" : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              onClick={() => deleting && run(() => documentService.remove(deleting.id), "Document deleted")}
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Documents;
