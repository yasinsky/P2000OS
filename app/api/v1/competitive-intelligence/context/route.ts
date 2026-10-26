import { NextResponse } from "next/server";
import { normaliseAxes, normalisePercent, normalisePoint } from "@/lib/context-manual";
import { ciErrorResponse, readRequestObject } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";

export const dynamic = "force-dynamic";

// POST { action, ... }: the manual parts of the Context view.
//   place      { companyId, x, y }       put a company on the positioning map (0-100)
//   unplace    { companyId }             take it off the map
//   axes       { xLabel, yLabel }        rename the map's axes
//   point      { id?, title, body? }     add or edit a thinking point
//   delete-point { id }
export async function POST(request: Request) {
  try {
    const input = await readRequestObject(request);
    const repository = getCiRepository();
    const now = new Date().toISOString();
    const companyId = typeof input.companyId === "string" ? input.companyId : "";
    switch (input.action) {
      case "place": {
        const x = normalisePercent(input.x);
        const y = normalisePercent(input.y);
        if (!companyId || x === null || y === null) throw new CiValidationError("Choose a company and a position.", "CONTEXT_PLACEMENT_INVALID", 400);
        if (!(await repository.listCompanies({ includeArchived: false })).some((company) => company.id === companyId && company.category === "competitor")) {
          throw new CiValidationError("Company not found.", "CONTEXT_COMPANY_NOT_FOUND", 404);
        }
        if (typeof input.mapKey !== "string") throw new CiValidationError("Reload the map before placing a company.", "POSITIONING_MAP_REQUIRED", 409);
        await repository.savePlacement(companyId, x, y, now, input.mapKey);
        return NextResponse.json({ companyId, x, y });
      }
      case "unplace":
        if (!companyId) throw new CiValidationError("Choose a company.", "CONTEXT_PLACEMENT_INVALID", 400);
        if (typeof input.mapKey !== "string") throw new CiValidationError("Reload the map before removing a company.", "POSITIONING_MAP_REQUIRED", 409);
        if (!(await repository.listCompanies({ includeArchived: false })).some((company) => company.id === companyId && company.category === "competitor")) throw new CiValidationError("Active competitor not found.", "CONTEXT_COMPANY_NOT_FOUND", 404);
        await repository.clearPlacement(companyId, input.mapKey);
        return NextResponse.json({ companyId });
      case "axes": {
        const axes = normaliseAxes(input);
        if (input.confirmReset !== true || typeof input.mapKey !== "string") throw new CiValidationError("Confirm that changing axes clears all company placements, including outside this scope.", "POSITIONING_RESET_REQUIRED", 409);
        await repository.savePositioningAxes(axes.xLabel, axes.yLabel, now, input.mapKey);
        return NextResponse.json(axes);
      }
      case "point": {
        const point = normalisePoint(input);
        if (!point) throw new CiValidationError("A thinking point needs a title.", "CONTEXT_POINT_INVALID", 400);
        const id = typeof input.id === "string" && input.id ? input.id : crypto.randomUUID();
        await repository.saveThinkingPoint({ id, ...point }, now);
        return NextResponse.json({ id, ...point });
      }
      case "delete-point": {
        if (typeof input.id !== "string" || !input.id) throw new CiValidationError("Choose a thinking point.", "CONTEXT_POINT_INVALID", 400);
        await repository.deleteThinkingPoint(input.id);
        return NextResponse.json({ id: input.id });
      }
      default:
        throw new CiValidationError("Unknown action.", "CONTEXT_ACTION_INVALID", 400);
    }
  } catch (error) {
    return ciErrorResponse(error);
  }
}
