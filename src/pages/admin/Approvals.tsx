import { useSearchParams } from "react-router-dom";
import { Loaded, Title } from "@/components/ecosystem/common";
import { DeptReports } from "@/components/fitdesk/DeptReports";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLoad } from "@/hooks/useLoad";
import type { FitdeskMe } from "@/services/fitdesk";
import Expenses from "./operations/Expenses";
import Requests from "./operations/Requests";

/** Everything waiting for a decision, in one place. */
const Approvals = () => {
  const me = useLoad<FitdeskMe>("/api/fitdesk/me");
  const asked = useSearchParams()[0].get("tab");
  return (
    <div className="space-y-6 p-6 lg:p-8">
      <Title title="Approval centre" subtitle="Requests, expense claims and department reports waiting for a decision." />
      <Loaded state={me}>
        {({ pages }) => (
          <Tabs key={asked} defaultValue={asked ?? (pages.includes("requests.approve") ? "requests" : pages.includes("expenses.review") ? "expenses" : "reports")}>
            <TabsList>
              {pages.includes("requests.approve") && <TabsTrigger value="requests">Requests</TabsTrigger>}
              {pages.includes("expenses.review") && <TabsTrigger value="expenses">Expenses</TabsTrigger>}
              {pages.includes("reports.view") && <TabsTrigger value="reports">Department reports</TabsTrigger>}
            </TabsList>
            <TabsContent value="requests"><Requests initialScope="inbox" /></TabsContent>
            <TabsContent value="expenses"><Expenses pages={pages} initialScope="review" /></TabsContent>
            <TabsContent value="reports"><DeptReports review /></TabsContent>
          </Tabs>
        )}
      </Loaded>
    </div>
  );
};

export default Approvals;
