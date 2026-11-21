import { NextResponse } from "next/server";
import { resolveCostPeriodSelection } from "../../../../../lib/cost-periods";
import { CONSUMPTION_SORTS, consumptionCsv, getUserConsumption, type ConsumptionSort } from "../../../../../lib/user-consumption";
import { requireAdminWorkspace, runtimeEnv } from "../../../../../lib/workspace/server";

export const dynamic = "force-dynamic";

/** Admin only: per-person consumption for a period, as CSV (`?range=14d|30d|3m`). */
export async function GET(request: Request) {
  let admin;
  try {
    admin = requireAdminWorkspace();
  } catch {
    return NextResponse.json({ error: "Only the admin can read consumption per user." }, { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const selection = resolveCostPeriodSelection({ range: params.get("range") ?? undefined });
  const requested = params.get("sort") as ConsumptionSort | null;
  const sort = requested && CONSUMPTION_SORTS.includes(requested) ? requested : "spend";
  const rows = await getUserConsumption(admin, runtimeEnv(), selection.current, sort);
  return new NextResponse(consumptionCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="consumption-${selection.current.start.toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
