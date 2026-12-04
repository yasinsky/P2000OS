import { storeOriginal } from "../../file-assets";
import { MAX_FILE_BYTES } from "../../dataset-files";
import { acquirePublicDocument, fetchClassifiedContent } from "../collection";
import { listCompanyProducts } from "../company-products";
import { workspaceDb } from "../../workspace/server";
import { getCiRepository } from "../repository";
import { getCompetitiveIntelligenceService } from "../service";
import { CiValidationError } from "../types";
import { ASSET_TYPE_LABELS, type AssetType } from "./gated-downloads";
import { chooseDownloads, proposeGatedDownloads, type ChooseDeps, type GatedDeps, type GatedProposeResult } from "./gated-downloads-flow";
import type { DiscoveryOrigin } from "./lifecycle";
import { getDiscoveryRepository } from "./server";

/** Production wiring for the gated-downloads lane: the shared page reader, bounded file capture, Dataset Files storage. */

export async function readHtml(url: string) {
  try {
    const document = await acquirePublicDocument(url);
    return { html: document.originalContent, finalUrl: document.finalUrl };
  } catch {
    return null;
  }
}

async function stageCounts(companyId: string) {
  const coverage = await getCiRepository().signals.funnelCoverage(companyId);
  return Object.fromEntries(coverage.stages.map((stage) => [stage.slug, stage.count]));
}

export async function proposeGatedDownloadsFor(companyId: string, options: { origin: DiscoveryOrigin; refresh?: boolean; onlyNew?: boolean }): Promise<GatedProposeResult> {
  const repository = getCiRepository();
  const company = await repository.getCompany(companyId);
  if (!company) throw new CiValidationError("Company not found.", "COMPANY_NOT_FOUND", 404);
  const deps: GatedDeps = {
    repository: getDiscoveryRepository(),
    company,
    readHtml,
    stageCounts: () => stageCounts(companyId),
    storedUrls: await repository.storedEvidenceUrls(companyId),
    productTerms: async () => {
      const { products } = await listCompanyProducts(workspaceDb(), { id: company.id, name: company.name, productUrls: company.productUrls });
      return [...new Set(products.map((product) => product.name).filter((name) => name && name.toLowerCase() !== company.name.toLowerCase()))];
    },
    now: () => new Date().toISOString(),
  };
  return proposeGatedDownloads(deps, options);
}

const fileNameOf = (url: string, title: string) => {
  const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
  return /\.pdf$/i.test(last) ? last.slice(0, 200) : `${title.slice(0, 80).replace(/[^\w.-]+/g, "-") || "download"}.pdf`;
};

/**
 * Fetches one file and stores it as evidence: the extracted text, the original in the file store, the address
 * it came from. Used for a file the person chose that needs no sign-up, and for the link in a download email.
 */
export async function saveFileFromUrl(input: { companyId: string; url: string; title: string; assetType: AssetType; provenance?: { parentEvidenceId: string; foundOn: string; linkText: string } }) {
  const captured = await fetchClassifiedContent(input.url);
  if (!/^application\/pdf/i.test(captured.contentType)) throw new Error("The link did not lead to a PDF file.");
  if (captured.bytes.byteLength > MAX_FILE_BYTES) throw new Error("The file is larger than 8 MB.");
  const name = fileNameOf(captured.finalUrl, input.title);
  const buffer = captured.bytes.buffer.slice(captured.bytes.byteOffset, captured.bytes.byteOffset + captured.bytes.byteLength) as ArrayBuffer;
  const stored = await storeOriginal(buffer, "pdf", name);
  const result = await getCompetitiveIntelligenceService().capturePlainText({
    companyId: input.companyId,
    title: input.title.slice(0, 300),
    content: captured.normalizedText,
    originalUrl: captured.finalUrl,
    labels: [ASSET_TYPE_LABELS[input.assetType]],
    file: { name, type: "pdf", pages: 1, sender: null, ...(stored ? { asset: stored } : {}) },
  }, { fields: { documentType: ASSET_TYPE_LABELS[input.assetType], product: "", sourceUrl: captured.finalUrl, ...(input.provenance ? { foundOnEvidenceId: input.provenance.parentEvidenceId, foundOnUrl: input.provenance.foundOn, linkText: input.provenance.linkText.slice(0, 200) } : {}) } });
  return { evidenceId: result.evidenceId, duplicateOfId: result.duplicateOfId ?? null };
}

const saveAsset = ({ companyId, asset }: Parameters<ChooseDeps["saveAsset"]>[0]) => saveFileFromUrl({ companyId, url: asset.url, title: asset.title, assetType: asset.assetType });

export function chooseDownloadsFor(workstreamId: string, urls: string[]) {
  return chooseDownloads({ repository: getDiscoveryRepository(), saveAsset, now: () => new Date().toISOString() }, { workstreamId, urls });
}
