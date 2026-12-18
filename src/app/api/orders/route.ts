import { NextResponse } from "next/server";
import { RateLimitError, assertSubmissionRateLimit } from "@/lib/db";
import { submitOrder } from "@/lib/submit-order";
import { OrderValidationError } from "@/lib/validate-order";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GLOBAL_BURST_LIMIT = 20;

function validIp(value: string): string | null {
  const ip = value.trim();
  if (!ip || ip.length > 64) return null;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.includes(":")) return ip;
  return null;
}

function rightmostIp(header: string | null): string | null {
  if (!header) return null;
  const parts = header.split(",").map((part) => part.trim()).filter(Boolean);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const ip = validIp(parts[index] ?? "");
    if (ip) return ip;
  }
  return null;
}

function trustedClientIp(request: Request): string | null {
  return (
    rightmostIp(request.headers.get("x-vercel-forwarded-for")) ||
    validIp(request.headers.get("x-real-ip") ?? "") ||
    rightmostIp(request.headers.get("x-forwarded-for"))
  );
}

export async function POST(request: Request) {
  try {
    const ip = trustedClientIp(request);
    if (ip) await assertSubmissionRateLimit(ip);
    else await assertSubmissionRateLimit("global", GLOBAL_BURST_LIMIT);
    const body = await request.json();
    const confirmation = await submitOrder(body);
    return NextResponse.json(confirmation, {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Order payload must be JSON." }, { status: 400 });
    }
    const status = error instanceof RateLimitError ? error.status : (error as { status?: number }).status;
    if (status === 429) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Too many requests." },
        { status: 429 },
      );
    }
    console.error("order submit failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json(
      { error: "The order could not be saved. Please try again." },
      { status: 500 },
    );
  }
}
