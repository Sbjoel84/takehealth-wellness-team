import { useSearchParams } from "react-router-dom";
import { DeptReports } from "@/components/fitdesk/DeptReports";
import { Loaded, Title } from "@/components/ecosystem/common";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLoad } from "@/hooks/useLoad";
import type { FitdeskMe } from "@/services/fitdesk";
import { inFitdesk } from "@/lib/fitdeskMode";
import Analytics from "./operations/Analytics";
import Deliverables from "./operations/Deliverables";
import DepartmentsReports from "./operations/DepartmentsReports";
import Expenses from "./operations/Expenses";
import Inventory from "./operations/Inventory";
import Overview from "./operations/Overview";
import Requests from "./operations/Requests";

/** Every tab asks the server; what is hidden here is only what the person could not use anyway. */
const Operations = () => {
  const [params, setParams] = useSearchParams();
  const me = useLoad<FitdeskMe>("/api/fitdesk/me");
  const tab = params.get("tab");
  // A notice or an escalation can ask for a particular list.
  const scope = params.get("scope") ?? undefined;
  const low = params.get("low") === "true";
  // In FitDesk, billing and reports are menu entries of their own rather than tabs.
  if (tab === "analytics") return <Analytics />;
  if (tab === "overview") return <Overview />;
  if (tab === "expenses" && inFitdesk("/admin/operations")) {
    return <div className="p-6 lg:p-8"><Loaded state={me}>{({ pages }) => <Expenses key={scope} pages={pages} initialScope={scope} />}</Loaded></div>;
  }

  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Operations" subtitle="Requests, approvals, expenses, stock and deliverables across every department." />
      <Loaded state={me}>
        {({ pages }) => (
          <Tabs value={params.get("tab") ?? "requests"} onValueChange={(tab) => setParams({ tab })}>
            <TabsList className="flex-wrap">
              {pages.includes("requests.create") && <TabsTrigger value="requests">Requests</TabsTrigger>}
              {pages.includes("expenses.create") && <TabsTrigger value="expenses">Expenses</TabsTrigger>}
              {(pages.includes("inventory.view") || pages.includes("inventory.manage")) && <TabsTrigger value="inventory">Inventory</TabsTrigger>}
              {pages.includes("requests.create") && <TabsTrigger value="deliverables">Deliverables</TabsTrigger>}
              <TabsTrigger value="departments">Departments</TabsTrigger>
              {pages.includes("reports.submit") && <TabsTrigger value="reports">My reports</TabsTrigger>}
            </TabsList>
            <TabsContent value="requests"><Requests key={scope} initialScope={scope} /></TabsContent>
            <TabsContent value="expenses"><Expenses key={scope} pages={pages} initialScope={scope} /></TabsContent>
            <TabsContent value="inventory"><Inventory key={String(low)} pages={pages} lowOnly={low} /></TabsContent>
            <TabsContent value="deliverables"><Deliverables key={scope} pages={pages} initialScope={scope} /></TabsContent>
            <TabsContent value="departments"><DepartmentsReports pages={pages} /></TabsContent>
            <TabsContent value="reports"><DeptReports canSend /></TabsContent>
          </Tabs>
        )}
      </Loaded>
    </div>
  );
};

export default Operations;
