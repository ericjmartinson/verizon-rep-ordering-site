import { NextResponse } from "next/server";
import { findLatestWebhookDiagnostic } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const latestOrder = await findLatestWebhookDiagnostic();
  return NextResponse.json(
    {
      secretConfigured: Boolean(process.env.AGENT_PORTAL_WEBHOOK_SECRET?.trim()),
      latestOrder,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
