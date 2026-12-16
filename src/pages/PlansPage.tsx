import { Link } from "react-router-dom";
import { Layout } from "@/components/layout/Layout";
import { Title } from "@/components/ecosystem/common";
import { PlanCards } from "@/components/ecosystem/Subscription";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const PlansPage = () => (
  <Layout>
    <div className="container mx-auto max-w-6xl space-y-8 px-4 py-10 md:px-8">
      <Title title="Plans" subtitle="Finding a facility and booking a visit never needs a paid plan." />
      <Tabs defaultValue="CLIENT">
        <TabsList>
          <TabsTrigger value="CLIENT">For you</TabsTrigger>
          <TabsTrigger value="FACILITY">For facilities</TabsTrigger>
        </TabsList>
        {(["CLIENT", "FACILITY"] as const).map((audience) => (
          <TabsContent key={audience} value={audience} className="pt-4">
            <PlanCards
              audience={audience}
              action={() => (
                <Button className="w-full" asChild>
                  <Link to={audience === "CLIENT" ? "/portal/care?tab=plan" : "/partner"}>Choose</Link>
                </Button>
              )}
            />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  </Layout>
);

export default PlansPage;
