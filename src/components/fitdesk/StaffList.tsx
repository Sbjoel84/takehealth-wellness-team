import { Link } from "react-router-dom";
import { Empty, Loaded, Rows } from "@/components/ecosystem/common";
import { useLoad } from "@/hooks/useLoad";
import { useStaffAccess } from "@/hooks/useStaffAccess";
import { roleName, type StaffRow } from "@/services/fitdesk";

/** Everyone registered as staff. Shown only to people who may manage staff, as the server requires. */
export function StaffList() {
  const allowed = useStaffAccess().pages.includes("staff.manage");
  const staff = useLoad<StaffRow[]>(allowed ? "/api/fitdesk/staff/all" : null);
  if (!allowed) return null;
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-bold">Registered staff{staff.data ? ` (${staff.data.length})` : ""}</h2>
        <Link to="/admin/staff" className="text-sm font-bold text-primary">Manage staff</Link>
      </div>
      <Loaded state={staff}>
        {(rows) => rows.length ? (
          <Rows head={["Name", "Email", "Role", "Staff code", "Status"]}>
            {rows.map((s) => (
              <tr key={s.userId}>
                <td className="font-medium">{s.name}</td><td>{s.email}</td><td>{roleName(s.role)}</td>
                <td>{s.staffCode ?? "–"}</td><td>{s.active ? "Active" : "Switched off"}</td>
              </tr>
            ))}
          </Rows>
        ) : <Empty title="No staff registered yet" />}
      </Loaded>
    </section>
  );
}
