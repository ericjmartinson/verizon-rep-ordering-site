import { NextResponse } from "next/server";
import { RateLimitError, assertSubmissionRateLimit } from "@/lib/db";
import { submitOrder } from "@/lib/submit-order";
import { OrderValidationError } from "@/lib/validate-order";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(request: Request) {
  try {
    await assertSubmissionRateLimit(clientIp(request));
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
