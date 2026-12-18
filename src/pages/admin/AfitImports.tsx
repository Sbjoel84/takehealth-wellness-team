import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { clientFrom } from "@/lib/pickedClient";
import { ClientPicker, type PickedClient } from "@/components/admin/ClientPicker";
import { AfitPanel } from "@/components/fitdesk/AfitPanel";
import { Title } from "@/components/ecosystem/common";

const AfitImports = () => {
  const [params] = useSearchParams();
  const [member, setMember] = useState<PickedClient | null>(() => clientFrom(params));
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="AFit imports" subtitle="Body-composition files from AFit, Apple Health and Health Connect. Health information: access is logged." />
      <div className="max-w-md"><ClientPicker value={member} onChange={setMember} /></div>
      {member && <AfitPanel key={member.id} base={`/api/fitdesk/members/${member.id}/afit`} />}
    </div>
  );
};

export default AfitImports;
