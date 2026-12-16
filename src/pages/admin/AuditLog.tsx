import { useState } from "react";
import { History } from "@/components/admin/Review";
import { Choice, Empty, Loaded, Pages, Text, Title } from "@/components/ecosystem/common";
import { useLoad } from "@/hooks/useLoad";
import { query, words, type AuditEntry, type Meta } from "@/services/ecosystem";

const TYPES = [
  "FACILITY", "ORGANISATION", "DOCUMENT", "STAFF", "SERVICE", "APPOINTMENT", "TRANSACTION", "SETTLEMENT", "SUBSCRIPTION", "PLAN",
  "DISCOUNT", "COMMISSION", "NETWORK", "MEMBER", "CLAIM", "PRODUCT", "ORDER", "REQUIREMENT", "CATEGORY", "SETTING",
];

const AuditLog = () => {
  const [filter, setFilter] = useState({ entityType: "", action: "", page: 1 });
  const log = useLoad<{ data: AuditEntry[]; meta: Meta }>(
    `/api/admin/audit${query({ ...filter, action: filter.action.trim().replace(/\s+/g, "_"), limit: 50 })}`,
  );
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Audit log" subtitle="Who did what in facilities, payments and settings. It can't be edited." />
      <div className="grid gap-4 sm:grid-cols-2 lg:max-w-2xl">
        <Choice label="About" value={filter.entityType} blank="Everything" options={TYPES.map((t) => [t, words(t)])} onChange={(entityType) => setFilter({ ...filter, entityType, page: 1 })} />
        <Text label="Action" placeholder="For example approve" value={filter.action} onChange={(action) => setFilter({ ...filter, action, page: 1 })} />
      </div>
      <Loaded state={log}>
        {({ data, meta }) =>
          data.length ? (
            <>
              <History entries={data} />
              <Pages meta={meta} onPage={(page) => setFilter({ ...filter, page })} />
            </>
          ) : (
            <Empty title="Nothing recorded" />
          )
        }
      </Loaded>
    </div>
  );
};

export default AuditLog;
