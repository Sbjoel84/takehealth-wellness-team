import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clientService } from "@/services/clientService";

export interface PickedClient {
  id: string;
  name: string;
}

interface Found {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
}

/** Find a client by name, email or phone. Works however many clients there are. */
export function ClientPicker({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: PickedClient | null;
  onChange: (client: PickedClient | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Found[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const term = search.trim();
    setResults(null);
    setFailed(false);
    if (term.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      clientService
        .getClients({ limit: 8, search: term })
        .then((res) => current && setResults((res as { data: Found[] }).data))
        .catch(() => current && setFailed(true));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5">
        <span className="truncate text-sm font-medium">{value.name}</span>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Choose another client" onClick={() => onChange(null)}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <Input
        id={id}
        autoComplete="off"
        placeholder="Type a name, email or phone number"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {failed && <p className="text-sm text-destructive">Couldn't search clients. Please try again.</p>}
      {results?.length === 0 && <p className="text-sm text-muted-foreground">No client found.</p>}
      {!!results?.length && (
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {results.map((c) => {
            const name = `${c.firstName} ${c.lastName}`.trim();
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => {
                    onChange({ id: c.id, name });
                    setSearch("");
                  }}
                >
                  <span className="font-medium">{name}</span>
                  <span className="block text-xs text-muted-foreground">{c.email || c.phone || "No contact details"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
