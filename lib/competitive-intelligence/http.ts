import { NextResponse } from "next/server";
import { CiValidationError } from "./types";

export async function readRequestObject(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const value = await request.json();
    return value && typeof value === "object"
      ? value as Record<string, unknown>
      : {};
  }
  const form = await request.formData();
  return Object.fromEntries(form.entries());
}

export function ciErrorResponse(error: unknown) {
  if (error instanceof CiValidationError) {
    return NextResponse.json(
      { error: error.message, code: error.code, ...(error.details ? { details: error.details } : {}) },
      { status: error.status },
    );
  }
  console.error(JSON.stringify({
    component: "competitive_intelligence",
    code: "UNEXPECTED_ERROR",
    message: error instanceof Error ? error.message : "Unknown error",
  }));
  return NextResponse.json(
    {
      error: "The request could not be completed.",
      code: "CI_UNEXPECTED_ERROR",
    },
    { status: 500 },
  );
}
