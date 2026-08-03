import { getEmailIntakeRepository } from "@/lib/email-intake/repository";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ emailId: string }> }) {
  const { emailId } = await params;
  const source = await getEmailIntakeRepository().getRawSource(emailId);
  if (!source) return new Response("Not found", { status: 404 });
  return new Response(source.rawSource, {
    headers: {
      "content-type": "message/rfc822; charset=utf-8",
      "content-disposition": `attachment; filename="email-${emailId}.eml"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-source-checksum": source.checksum,
    },
  });
}
