import { Award } from "lucide-react";
import type { Achievement } from "@/services/gym";

export function Achievements({ list }: { list: Achievement[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {list.map((a) => (
        <li key={a.code} className={`rounded-lg border p-3 ${a.earned ? "border-[#82C326] bg-[#82C326]/10" : "opacity-50"}`}>
          <p className="flex items-center gap-2 text-sm font-semibold"><Award className="h-4 w-4" />{a.title}</p>
          <p className="text-xs text-muted-foreground">{a.description}{!a.earned && " (not yet)"}</p>
        </li>
      ))}
    </ul>
  );
}
