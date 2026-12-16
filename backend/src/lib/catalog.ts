import catalog from "../data/services.json" with { type: "json" };

/**
 * The services and plans the mobile app offers. Edit ../data/services.json to change
 * a price: the app reads it from GET /api/services, so no app update is needed.
 */

const baseUrl = (process.env.BETTER_AUTH_URL || "http://localhost:5000").replace(/\/$/, "");

export const publicCatalog = {
  ...catalog,
  services: catalog.services.map((s) => ({ ...s, image: baseUrl + s.image })),
};

export const payment = catalog.payment;

export const serviceTitle = (id: string | null) =>
  catalog.services.find((s) => s.id === id)?.title ?? null;

export interface PlanChoice {
  serviceId: string;
  planId: string;
  optionName: string | null;
  serviceTitle: string;
  planName: string;
  priceText: string;
  /** Whole Naira. */
  amount: number;
}

/** The plan as it is sold today, or a message saying what is wrong with the choice. */
export function choosePlan(
  serviceId: string,
  planId: string,
  optionName?: string,
): PlanChoice | { error: string } {
  const service = catalog.services.find((s) => s.id === serviceId);
  const plan = service?.plans.find((p) => p.planId === planId);
  if (!service || !plan) return { error: "This plan is no longer available." };

  // Some plans are sold in several sizes, each with its own price.
  const option = plan.options.find((o) => o.name === optionName);
  if (plan.options.length ? !option : optionName) {
    return plan.options.length
      ? { error: `Choose one of: ${plan.options.map((o) => o.name).join(", ")}.` }
      : { error: "This plan has no options to choose from." };
  }
  const sold = option ?? plan;
  return {
    serviceId,
    planId,
    optionName: option?.name ?? null,
    serviceTitle: service.title,
    planName: plan.name,
    priceText: sold.priceText,
    amount: sold.priceMin,
  };
}
