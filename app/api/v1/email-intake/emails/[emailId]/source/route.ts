import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return new Response("Unauthorized", { status: 401 });
  const source = await repository.getRawSource(emailId);
  if (!source) return new Response("Not found", { status: 404 });
  return new Response(source.bytes, {
    headers: {
      "content-type": "message/rfc822; charset=utf-8",
      "content-disposition": `attachment; filename="email-${emailId}.eml"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-source-checksum": source.checksum,
    },
  });
}
