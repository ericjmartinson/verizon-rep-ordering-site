import type { PricingScenario, RouterTier } from "./catalog";

export type ShippingOption = "FREE" | "OVERNIGHT";
export type OrderKind = "FREE" | "PAID" | "MIXED";

export type OrderItemInput = {
  id: string;
  quantity: number;
};

export type OrderSubmitInput = {
  idempotencyKey: string;
  recommendRouter: boolean;
  items: OrderItemInput[];
  agentSelection: string;
  agentOtherName: string;
  verizonRep: {
    name: string;
    email: string;
    phone: string;
  };
  customer: {
    company: string;
    contactName: string;
    email: string;
    phone: string;
  };
  shippingAddress: {
    firstName: string;
    lastName: string;
    street: string;
    line2: string;
    city: string;
    state: string;
    zip: string;
    country: string;
  };
  shippingOption: ShippingOption;
  notes: string;
};

export type PricedItem = {
  id: string;
  model: string;
  manufacturer: string;
  displayName: string;
  tier: RouterTier;
  pricingScenario: PricingScenario | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type PublicOrderConfirmation = {
  requestId: string;
  createdAt: string;
  orderKind: OrderKind;
  recommendRouter: boolean;
  assignedAgent: { name: string };
  verizonRep: { name: string; email: string; phone: string };
  customer: {
    company: string;
    contactName: string;
    email: string;
    phone: string;
  };
  shippingAddress: OrderSubmitInput["shippingAddress"];
  shippingOption: ShippingOption;
  shippingCost: number;
  items: PricedItem[];
  hardwareSubtotal: number;
  orderTotal: number;
  notes: string;
  nextSteps: string;
};

export type DuplicateOrderResponse = {
  requestId: string;
  status: "received";
  duplicate: true;
};
