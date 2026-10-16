import { NextResponse } from "next/server";
import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { getCiRepository } from "@/lib/competitive-intelligence/repository";
import { CiValidationError } from "@/lib/competitive-intelligence/types";
import { contentKey, findDuplicate } from "@/lib/dataset-files";
import { FileConvertError, convertFile } from "@/lib/dataset-files-convert";
import { storeOriginal } from "@/lib/file-assets";

export const dynamic = "force-dynamic";

// POST multipart { file }: convert an .eml, .pdf or .pptx into a draft (Markdown, source,
// metadata, suggested company and labels). Nothing is stored until it is confirmed.
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new CiValidationError("Choose a file to convert.", "FILE_REQUIRED", 400);
    const companies = (await getCiRepository().listCompanies())
      .filter((company) => company.status === "active")
      .map((company) => ({ id: company.id, name: company.name, websiteUrl: company.websiteUrl }));
    try {
      const draft = await convertFile(file, companies);
      const duplicate = findDuplicate(
        { title: draft.title, companyId: draft.companyId, sender: draft.sender, date: draft.date, key: contentKey(draft.markdown) },
        await getCiRepository().listDuplicateKeys(),
      );
      // Keep the uploaded original so the preview can open or download it after the file is confirmed.
      const asset = await storeOriginal(await file.arrayBuffer(), draft.type, file.name).catch(() => null);
      return NextResponse.json({ draft: { ...draft, duplicate, asset } });
    } catch (error) {
      if (error instanceof FileConvertError) {
        throw new CiValidationError(error.message, "FILE_CONVERT_FAILED", error.status);
      }
      throw error;
    }
  } catch (error) {
    return ciErrorResponse(error);
  }
}
