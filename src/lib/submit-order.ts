import { resolveAssignedAgent } from "./agents.server";
import {
  findOrderByIdempotencyKey,
  insertOrder,
  updateWebhookStatus,
  type StoredOrder,
} from "./db";
import type { PublicOrderConfirmation } from "./order-types";
import { parseOrderInput, priceOrder } from "./validate-order";

const NEXT_STEPS =
  "Your order request has been sent to twenty7 Tech. Your agent will confirm the order and send you the device details.";

const hits = new Map<string, number[]>();

export function assertRateLimit(ip: string): void {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const recent = (hits.get(ip) ?? []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= 12) {
    const error = new Error("Too many order requests. Please wait a few minutes and try again.");
    (error as Error & { status: number }).status = 429;
    throw error;
  }
  recent.push(now);
  hits.set(ip, recent);
}

function publicConfirmation(order: StoredOrder): PublicOrderConfirmation {
  const payload = order.payload;
  const assigned = (payload.assignedAgent ?? {}) as { name?: string };
  return {
    requestId: order.requestId,
    createdAt: order.createdAt,
    orderKind: payload.orderKind as PublicOrderConfirmation["orderKind"],
    recommendRouter: Boolean(payload.recommendRouter),
    assignedAgent: { name: assigned.name || "Not sure / Any available agent" },
    verizonRep: payload.verizonRep as PublicOrderConfirmation["verizonRep"],
    customer: payload.customer as PublicOrderConfirmation["customer"],
    shippingAddress: payload.shippingAddress as PublicOrderConfirmation["shippingAddress"],
    shippingOption: payload.shippingOption as PublicOrderConfirmation["shippingOption"],
    shippingCost: Number(payload.shippingCost ?? 0),
    items: payload.items as PublicOrderConfirmation["items"],
    hardwareSubtotal: Number(payload.hardwareSubtotal ?? 0),
    orderTotal: Number(payload.orderTotal ?? 0),
    notes: String(payload.notes ?? ""),
    nextSteps: NEXT_STEPS,
  };
}

async function postWebhook(payload: Record<string, unknown>): Promise<{
  status: "not_configured" | "sent" | "failed";
  error: string | null;
}> {
  const url = process.env.AGENT_PORTAL_WEBHOOK_URL?.trim() ?? "";
  if (!url) return { status: "not_configured", error: null };

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { status: "failed", error: "Webhook URL is invalid." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { status: "failed", error: "Webhook URL must be http or https." };
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const secret = process.env.AGENT_PORTAL_WEBHOOK_SECRET?.trim() ?? "";
  if (secret) headers["X-Portal-Secret"] = secret;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(parsed.toString(), {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { status: "failed", error: `Webhook returned HTTP ${response.status}.` };
    }
    return { status: "sent", error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook request failed.";
    return { status: "failed", error: message.slice(0, 240) };
  } finally {
    clearTimeout(timer);
  }
}

export async function submitOrder(body: unknown): Promise<PublicOrderConfirmation> {
  const input = parseOrderInput(body);
  const existing = await findOrderByIdempotencyKey(input.idempotencyKey);
  if (existing) return publicConfirmation(existing);

  const priced = priceOrder(input);
  const assignedAgent = resolveAssignedAgent(input.agentSelection, input.agentOtherName);
  const webhookConfigured = Boolean(process.env.AGENT_PORTAL_WEBHOOK_URL?.trim());

  const payload: Record<string, unknown> = {
    orderKind: priced.orderKind,
    recommendRouter: input.recommendRouter,
    assignedAgent,
    verizonRep: input.verizonRep,
    customer: input.customer,
    shippingAddress: input.shippingAddress,
    shippingOption: input.shippingOption,
    items: priced.items.map((item) => ({
      model: item.model,
      manufacturer: item.manufacturer,
      displayName: item.displayName,
      tier: item.tier,
      pricingScenario: item.pricingScenario,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    hardwareSubtotal: priced.hardwareSubtotal,
    shippingCost: priced.shippingCost,
    orderTotal: priced.hardwareSubtotal + priced.shippingCost,
    notes: input.notes,
    pricingScenario: priced.pricingScenario,
  };

  const stored = await insertOrder({
    idempotencyKey: input.idempotencyKey,
    orderKind: priced.orderKind,
    webhookStatus: webhookConfigured ? "failed" : "not_configured",
    payload,
  });

  if (stored.webhookStatus === "sent" || stored.webhookStatus === "not_configured") {
    return publicConfirmation(stored);
  }

  const webhookPayload = {
    ...stored.payload,
    requestId: stored.requestId,
    createdAt: stored.createdAt,
  };
  const webhook = await postWebhook(webhookPayload);
  const updatedPayload = { ...webhookPayload, webhookStatus: webhook.status };
  await updateWebhookStatus(stored.requestId, webhook.status, webhook.error, updatedPayload);

  return publicConfirmation({
    ...stored,
    webhookStatus: webhook.status,
    webhookError: webhook.error,
    payload: updatedPayload,
  });
}
