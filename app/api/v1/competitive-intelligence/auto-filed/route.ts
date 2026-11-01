import { NextResponse } from "next/server";
import { getEventRepository } from "@/lib/competitive-intelligence/events-repository";
import { recordDecision } from "@/lib/competitive-intelligence/feedback";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";

export const dynamic = "force-dynamic";

// POST { entity: signal|event, id, decision: confirm|reject }: your correction of something AI filed.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { entity?: unknown; id?: unknown; decision?: unknown } | null;
  const { entity, id, decision } = body ?? {};
  if ((entity !== "signal" && entity !== "event") || typeof id !== "string" || (decision !== "confirm" && decision !== "reject")) {
    return NextResponse.json({ error: "Send entity, id and decision." }, { status: 400 });
  }
  const signals = getCiRepository().signals;
  const store = entity === "signal" ? signals : getEventRepository();
  const now = new Date();
  const changed = await store.decideAutoFiled(id, decision, now.toISOString());
  if (!changed) return NextResponse.json({ error: "This item has already been reviewed." }, { status: 409 });
  await recordDecision(signals, {
    entityType: entity,
    entityId: id,
    decision: decision === "confirm" ? "accept" : "reject",
    reason: decision === "reject" ? "auto_filed_rejected" : undefined,
    policyVersions: { autoFiling: "1" },
    pattern: {},
  }, { id: () => crypto.randomUUID(), now: () => now });
  return NextResponse.json({ ok: true });
}
