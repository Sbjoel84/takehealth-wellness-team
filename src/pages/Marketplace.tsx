import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Minus, Plus, Search } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Choice, Empty, Loaded, Pages, Text, Title } from "@/components/ecosystem/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAsk } from "@/hooks/useAsk";
import { useAuth } from "@/hooks/useAuth";
import { useLoad } from "@/hooks/useLoad";
import { useToast } from "@/hooks/use-toast";
import { goToPayment, naira, post, query, type Meta, type Order, type Payment, type Product } from "@/services/ecosystem";

const CATEGORIES: [string, string][] = [
  ["MEDICAL_EQUIPMENT", "Medical equipment"],
  ["WELLNESS", "Wellness products"],
];

const Marketplace = () => {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [basket, setBasket] = useState<{ product: Product; quantity: number }[]>([]);
  const products = useLoad<{ data: Product[]; meta: Meta }>(
    `/api/directory/products${query({ q: params.get("q"), category: params.get("category"), page: params.get("page"), limit: 24 })}`,
  );
  const { ask, dialog } = useAsk();
  const { toast } = useToast();
  const { isAuthenticated, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const search = (changes: Record<string, string>) =>
    setParams(Object.entries({ q, category: params.get("category") ?? "", ...changes }).filter(([, v]) => v));
  const change = (product: Product, by: number) => {
    const seller = basket[0]?.product.partner;
    if (by > 0 && seller && seller.id !== product.partner?.id) {
      toast({ title: "One seller at a time", description: `Finish your order from ${seller.name} first, or empty it.` });
      return;
    }
    const now = basket.find((b) => b.product.id === product.id)?.quantity ?? 0;
    const quantity = Math.min(product.stock, 100, now + by);
    const rest = basket.filter((b) => b.product.id !== product.id);
    setBasket(quantity > 0 ? [...rest, { product, quantity }] : rest);
  };
  const total = basket.reduce((sum, b) => sum + b.product.priceKobo * b.quantity, 0);

  const order = () => {
    if (!isAuthenticated) return navigate("/login", { state: { from: location } });
    ask({
      title: `Order from ${basket[0].product.partner?.name}`,
      description: `${naira(total)}. The seller delivers your order.`,
      fields: [
        { key: "deliveryName", label: "Name" },
        { key: "deliveryPhone", label: "Phone number" },
        { key: "deliveryAddress", label: "Delivery address", type: "long" },
      ],
      confirm: "Order and pay",
      action: async (v) => {
        const created = await post<Order>("/api/client/orders", {
          ...v,
          items: basket.map((b) => ({ productId: b.product.id, quantity: b.quantity })),
        });
        setBasket([]);
        try {
          if (goToPayment(await post<Payment>(`/api/client/orders/${created.id}/pay`))) return;
        } catch {
          // The order is saved. It can be paid from the orders page.
        }
        navigate("/portal/care?tab=orders");
      },
    });
  };

  return (
    <Layout>
      <div className="container mx-auto max-w-6xl space-y-8 px-4 py-10 md:px-8">
        <Title title="Equipment and wellness products" subtitle="From sellers whose registration TakeHealth has checked." />
        <form
          className="grid items-end gap-4 rounded-xl border bg-card p-5 md:grid-cols-[1fr_16rem_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            search({});
          }}
        >
          <Text label="Search" value={q} onChange={setQ} />
          <Choice label="Category" value={params.get("category")} onChange={(category) => search({ category })} blank="Everything" options={CATEGORIES} />
          <Button type="submit">
            <Search className="mr-2 h-4 w-4" />
            Search
          </Button>
        </form>
        <Loaded state={products}>
          {({ data, meta }) =>
            !data.length ? (
              <Empty title="No products yet">
                Do you sell medical equipment or wellness products?{" "}
                <Link to="/partner" className="font-medium text-primary hover:underline">
                  Become a seller
                </Link>
              </Empty>
            ) : (
              <>
                <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {data.map((p) => {
                    const quantity = basket.find((b) => b.product.id === p.id)?.quantity ?? 0;
                    return (
                      <Card key={p.id}>
                        <CardContent className="flex h-full flex-col gap-2 p-5">
                          <h2 className="font-serif text-lg font-semibold">{p.name}</h2>
                          <p className="text-sm text-muted-foreground">Sold by {p.partner?.name}</p>
                          {p.description && <p className="line-clamp-4 whitespace-pre-line text-sm">{p.description}</p>}
                          <div className="mt-auto flex items-center justify-between pt-3">
                            <span className="font-medium">{naira(p.priceKobo)}</span>
                            {!p.stock ? (
                              <span className="text-sm text-muted-foreground">Out of stock</span>
                            ) : quantity ? (
                              <span className="flex items-center gap-2">
                                <Button size="icon" variant="outline" aria-label={`One less ${p.name}`} onClick={() => change(p, -1)}>
                                  <Minus className="h-4 w-4" />
                                </Button>
                                {quantity}
                                <Button size="icon" variant="outline" aria-label={`One more ${p.name}`} onClick={() => change(p, 1)}>
                                  <Plus className="h-4 w-4" />
                                </Button>
                              </span>
                            ) : (
                              <Button size="sm" onClick={() => change(p, 1)}>
                                Add
                              </Button>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
                <Pages meta={meta} onPage={(page) => search({ page: String(page) })} />
              </>
            )
          }
        </Loaded>
        {basket.length > 0 && (
          <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 shadow-lg">
            <p>
              <strong>{naira(total)}</strong> from {basket[0].product.partner?.name}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setBasket([])}>
                Empty
              </Button>
              <Button onClick={order} disabled={isAdmin}>
                {isAuthenticated ? "Order" : "Sign in to order"}
              </Button>
            </div>
          </div>
        )}
        {dialog}
      </div>
    </Layout>
  );
};

export default Marketplace;
