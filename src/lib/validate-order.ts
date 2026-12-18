import { getRouter, unitPriceFor, type PricingScenario } from "./catalog";
import type { OrderKind, OrderSubmitInput, PricedItem, ShippingOption } from "./order-types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_QTY = 20;
const MIN_QTY = 1;

export class OrderValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
  }
}

function clean(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function requireText(value: unknown, label: string, max: number): string {
  const text = clean(value, max);
  if (!text) throw new OrderValidationError(`${label} is required.`);
  return text;
}

function optionalEmail(value: unknown, label: string): string {
  const text = clean(value, 160);
  if (!text) return "";
  if (!EMAIL_RE.test(text)) throw new OrderValidationError(`${label} must be a valid email.`);
  return text;
}

function requireEmail(value: unknown, label: string): string {
  const text = optionalEmail(value, label);
  if (!text) throw new OrderValidationError(`${label} is required.`);
  return text;
}

export function parseOrderInput(body: unknown): OrderSubmitInput {
  if (!body || typeof body !== "object") {
    throw new OrderValidationError("Order payload is required.");
  }
  const raw = body as Record<string, unknown>;
  const verizonRep = (raw.verizonRep ?? {}) as Record<string, unknown>;
  const customer = (raw.customer ?? {}) as Record<string, unknown>;
  const shippingAddress = (raw.shippingAddress ?? {}) as Record<string, unknown>;

  const idempotencyKey = requireText(raw.idempotencyKey, "Idempotency token", 80);
  if (!/^[A-Za-z0-9._:-]{8,80}$/.test(idempotencyKey)) {
    throw new OrderValidationError("Idempotency token is invalid.");
  }

  const pricingScenario: PricingScenario =
    raw.pricingScenario === "Backup" ? "Backup" : "Primary";
  const recommendRouter = Boolean(raw.recommendRouter);
  const shippingOption: ShippingOption =
    raw.shippingOption === "OVERNIGHT" ? "OVERNIGHT" : "FREE";

  const itemsRaw = Array.isArray(raw.items) ? raw.items : [];
  if (itemsRaw.length > 40) {
    throw new OrderValidationError("Too many router lines on this order.");
  }

  const items = itemsRaw.map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new OrderValidationError(`Router line ${index + 1} is invalid.`);
    }
    const item = entry as Record<string, unknown>;
    const id = requireText(item.id, `Router line ${index + 1}`, 80);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < MIN_QTY || quantity > MAX_QTY) {
      throw new OrderValidationError(
        `Quantity for router line ${index + 1} must be between ${MIN_QTY} and ${MAX_QTY}.`,
      );
    }
    return { id, quantity };
  });

  const parsed: OrderSubmitInput = {
    idempotencyKey,
    pricingScenario,
    recommendRouter,
    items,
    agentSelection: clean(raw.agentSelection, 80) || "Not sure / Any available agent",
    agentOtherName: clean(raw.agentOtherName, 80),
    verizonRep: {
      name: requireText(verizonRep.name, "Verizon rep name", 120),
      email: requireEmail(verizonRep.email, "Verizon rep email"),
      phone: clean(verizonRep.phone, 40),
    },
    customer: {
      company: requireText(customer.company, "Company name", 160),
      contactName: clean(customer.contactName, 120),
      email: optionalEmail(customer.email, "Customer email"),
      phone: clean(customer.phone, 40),
    },
    shippingAddress: {
      firstName: requireText(shippingAddress.firstName, "Shipping first name", 80),
      lastName: requireText(shippingAddress.lastName, "Shipping last name", 80),
      street: requireText(shippingAddress.street, "Street address", 160),
      line2: clean(shippingAddress.line2, 160),
      city: requireText(shippingAddress.city, "City", 80),
      state: requireText(shippingAddress.state, "State", 40),
      zip: requireText(shippingAddress.zip, "ZIP", 20),
      country: clean(shippingAddress.country, 40) || "US",
    },
    shippingOption,
    notes: clean(raw.notes, 2000),
  };

  if (parsed.agentSelection === "Other" && !parsed.agentOtherName) {
    throw new OrderValidationError("Enter the twenty7 Tech agent name, or choose another option.");
  }

  return parsed;
}

export function priceOrder(input: OrderSubmitInput): {
  items: PricedItem[];
  hardwareSubtotal: number;
  shippingCost: number;
  orderKind: OrderKind;
  hasPaid: boolean;
} {
  if (input.items.length === 0 && !input.recommendRouter) {
    throw new OrderValidationError(
      "Add at least one router, or choose “Not sure — recommend a router.”",
    );
  }
  if (input.recommendRouter && input.items.length === 0 && !input.notes) {
    throw new OrderValidationError(
      "Tell us what the customer needs so twenty7 Tech can recommend a router.",
    );
  }

  const merged = new Map<string, number>();
  for (const item of input.items) {
    merged.set(item.id, (merged.get(item.id) ?? 0) + item.quantity);
  }

  const items: PricedItem[] = [];
  for (const [id, quantity] of merged) {
    if (quantity > MAX_QTY) {
      throw new OrderValidationError(`Quantity for a single router cannot exceed ${MAX_QTY}.`);
    }
    const router = getRouter(id);
    if (!router) throw new OrderValidationError("One of the selected routers is not available.");
    const unitPrice = unitPriceFor(router, input.pricingScenario);
    if (unitPrice === null) {
      throw new OrderValidationError(
        `${router.displayName} is available for Primary Internet only. Switch the pricing toggle or remove it.`,
      );
    }
    items.push({
      id: router.id,
      model: router.model,
      manufacturer: router.manufacturer,
      displayName: router.displayName,
      tier: router.tier,
      pricingScenario: router.tier === "paid" ? input.pricingScenario : null,
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
    });
  }

  const hasFree = items.some((item) => item.tier === "free");
  const hasPaid = items.some((item) => item.tier === "paid");
  if (hasPaid && !input.customer.email) {
    throw new OrderValidationError(
      "Customer email is required when paid routers are included so twenty7 Tech can send the invoice.",
    );
  }

  const hardwareSubtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const shippingCost = input.shippingOption === "OVERNIGHT" ? 40 : 0;
  const orderKind: OrderKind = hasFree && hasPaid ? "MIXED" : hasPaid ? "PAID" : "FREE";

  return { items, hardwareSubtotal, shippingCost, orderKind, hasPaid };
}
