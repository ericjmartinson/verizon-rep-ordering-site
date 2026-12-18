import { resolveAssignedAgent } from "./agents.server";
import {
  findOrderByIdempotencyKey,
  insertOrder,
  updateWebhookStatus,
  type StoredOrder,
} from "./db";
import type { DuplicateOrderResponse, PublicOrderConfirmation } from "./order-types";
import { parseOrderInput, priceOrder } from "./validate-order";

const NEXT_STEPS =
  "Your order request has been sent to twenty7 Tech. Your agent will confirm the order and send you the device details.";

const DEFAULT_WEBHOOK_URL =
  "https://script.google.com/macros/s/AKfycbxDflvdoGuPM5zXBEqn_c7m9L3IHGul5slr2AsB2OD6npyvXk15Ksud8bt8ddWRlds/exec";

function webhookUrl(): string {
  return process.env.AGENT_PORTAL_WEBHOOK_URL?.trim() || DEFAULT_WEBHOOK_URL;
}

function duplicateResponse(requestId: string): DuplicateOrderResponse {
  return { requestId, status: "received", duplicate: true };
}

function redact(message: string, secret: string): string {
  const cleaned = secret ? message.split(secret).join("[redacted]") : message;
  return cleaned.slice(0, 240);
}

function allowedRedirect(next: URL, original: URL): boolean {
  const localHttp =
    next.protocol === "http:" && (next.hostname === "127.0.0.1" || next.hostname === "localhost");
  if (next.protocol !== "https:" && !localHttp) return false;
  if (next.hostname === original.hostname) return true;
  if (next.hostname === "script.google.com" || next.hostname === "script.googleusercontent.com") {
    return true;
  }
  return next.hostname.endsWith(".googleusercontent.com");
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
  status: "sent" | "failed";
  error: string | null;
}> {
  const secret = process.env.AGENT_PORTAL_WEBHOOK_SECRET?.trim() ?? "";
  let parsed: URL;
  try {
    parsed = new URL(webhookUrl());
  } catch {
    return { status: "failed", error: "Webhook URL is invalid." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { status: "failed", error: "Webhook URL must be http or https." };
  }
  if (secret) parsed.searchParams.set("secret", secret);

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret) headers["X-Portal-Secret"] = secret;
  const outbound = secret ? { ...payload, secret } : payload;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let response = await fetch(parsed.toString(), {
      method: "POST",
      headers,
      body: JSON.stringify(outbound),
      redirect: "manual",
      cache: "no-store",
      signal: controller.signal,
    });
    for (let hop = 0; hop < 5 && response.status >= 300 && response.status < 400; hop += 1) {
      const location = response.headers.get("location");
      if (!location) {
        return { status: "failed", error: "Webhook redirect was not followed." };
      }
      const next = new URL(location, parsed);
      if (!allowedRedirect(next, parsed)) {
        return { status: "failed", error: "Webhook redirect was not followed." };
      }
      const cookie = response.headers.get("set-cookie");
      response = await fetch(next, {
        method: "GET",
        headers: cookie ? { cookie } : undefined,
        redirect: "manual",
        cache: "no-store",
        signal: controller.signal,
      });
    }
    if (response.status >= 300 && response.status < 400) {
      return { status: "failed", error: "Webhook redirect was not followed." };
    }
    const text = await response.text();
    if (!response.ok) {
      return { status: "failed", error: `Webhook returned HTTP ${response.status}.` };
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      return { status: "failed", error: "Webhook response was not JSON." };
    }
    if (!parsedJson || typeof parsedJson !== "object") {
      return { status: "failed", error: "Webhook response was not JSON." };
    }
    const record = parsedJson as { ok?: unknown; error?: unknown };
    if (record.ok === false) {
      const message = typeof record.error === "string" ? record.error : "Webhook rejected the order.";
      return { status: "failed", error: redact(message, secret) };
    }
    return { status: "sent", error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook request failed.";
    return { status: "failed", error: redact(message, secret) };
  } finally {
    clearTimeout(timer);
  }
}

export async function submitOrder(
  body: unknown,
): Promise<PublicOrderConfirmation | DuplicateOrderResponse> {
  const input = parseOrderInput(body);
  const existing = await findOrderByIdempotencyKey(input.idempotencyKey);
  if (existing) return duplicateResponse(existing.requestId);

  const priced = priceOrder(input);
  const assignedAgent = resolveAssignedAgent(input.agentSelection, input.agentOtherName);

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

  const inserted = await insertOrder({
    idempotencyKey: input.idempotencyKey,
    orderKind: priced.orderKind,
    webhookStatus: "failed",
    payload,
  });
  if (!inserted.created) return duplicateResponse(inserted.order.requestId);

  const stored = inserted.order;
  const webhookPayload = {
    ...stored.payload,
    requestId: stored.requestId,
    createdAt: stored.createdAt,
  };
  const webhook = await postWebhook(webhookPayload);
  const updatedPayload = { ...webhookPayload, webhookStatus: webhook.status };
  try {
    await updateWebhookStatus(stored.requestId, webhook.status, webhook.error, updatedPayload);
  } catch (error) {
    console.error(
      "webhook status save failed",
      stored.requestId,
      error instanceof Error ? error.message : "unknown",
    );
  }
  console.info(`webhook ${stored.requestId} ${webhook.status}`);

  return publicConfirmation({
    ...stored,
    webhookStatus: webhook.status,
    webhookError: webhook.error,
    payload: updatedPayload,
  });
}
