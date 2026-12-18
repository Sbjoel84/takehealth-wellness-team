import { useState } from "react";
import { Loaded, Text } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAction, useLoad } from "@/hooks/useLoad";
import { put } from "@/services/ecosystem";

interface Org { headquarters: string; operatingHours: string; healthDataPolicy: string }

type Part = "details" | "policy";

function Form({ org, show }: { org: Org; show: Part }) {
  const [f, setF] = useState(org);
  const { busy, run } = useAction();
  return (
    <div className="space-y-4">
      {show === "details" ? (
        <>
          <Text label="Headquarters" value={f.headquarters} onChange={(headquarters) => setF({ ...f, headquarters })} />
          <Text label="Operating hours" value={f.operatingHours} onChange={(operatingHours) => setF({ ...f, operatingHours })} />
        </>
      ) : <Text label="Health and clinical data boundary policy" long value={f.healthDataPolicy} onChange={(healthDataPolicy) => setF({ ...f, healthDataPolicy })} />}
      <Button disabled={busy} onClick={() => run(() => put("/api/fitdesk/organisation", f), "Saved")}>Save</Button>
    </div>
  );
}

export function Organisation({ show }: { show: Part }) {
  const org = useLoad<Org>("/api/fitdesk/organisation");
  return (
    <Card className="max-w-2xl">
      <CardHeader><CardTitle className="text-base">{show === "details" ? "Organisation and locations" : "Clinical boundary and policies"}</CardTitle></CardHeader>
      <CardContent><Loaded state={org}>{(o) => <Form org={o} show={show} />}</Loaded></CardContent>
    </Card>
  );
}
