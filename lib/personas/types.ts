export const TOPICS = {
  socio_economic: "Socio-economic summary", business_priorities: "Business priorities", jobs_to_be_done: "Jobs to be done (as a user)",
  business_profile: "Business profile", professional_context: "Professional context",
  everyday_priorities: "Priorities", challenges: "Challenges", media_consumption: "Trusted channels",
  solution_triggers: "Buying triggers", objections: "Objections", messaging_angles: "Messaging",
  stakeholders: "Stakeholders", icp_fit: "ICP fit", sales_notes: "Sales notes",
} as const;
export type Topic = keyof typeof TOPICS;
export type Confidence = "high" | "medium" | "low";
export type EvidenceReference = {
  documentId: string; documentTitle: string; documentUrl?: string; sourceType: string;
  page?: number; section?: string; excerpt: string; processedAt: string; confidence: Confidence;
};
export type KnowledgeBlock = {
  id: string; category: Topic; title: string; content: string; sources: EvidenceReference[];
  confidence: Confidence; lastUpdated: string; status: "baseline" | "accepted" | "needs_review";
  kind?: "observation" | "inference" | "conflict";
};
export type Proposal = {
  id: string; blockId: string | null; category: Topic; title: string; before: string | null;
  after: string; source: EvidenceReference; confidence: Confidence;
  kind: "observation" | "inference" | "conflict";
  status: "pending" | "accepted" | "rejected"; createdAt: string; decidedAt: string | null;
};
export type Persona = {
  id: string; title: string; roleGroup: string; summary: string;
  roleInBuyingProcess: string[]; primaryPainPoint: string; primaryValueAngle: string;
  stakeholders: string[]; hypothesis: boolean;
  icp: { segment: string; companyCharacteristics: Record<string, string>; salesNotes: Record<string, string>; localizedVariations: string[] };
  purchaseCycle: { stepId: string; roleBadges: string[]; contribution: string }[];
  blocks: KnowledgeBlock[]; proposals: Proposal[];
  revision: number; createdAt: string; updatedAt: string;
  archivedAt?: string | null;
  /** Absent on profiles created before the wizard: those are buyers. */
  kind?: PersonaKind;
  /** A human-face emoji, only a visual differentiator. */
  avatar?: string;
};
export type PersonaKind = "buyer" | "user";
export type PersonaSource = {
  id: string; title: string; sourceFile: string; sourceType: string; relatedPersonas: string[];
  region: string; marketVertical: string; confidence: Confidence; content: string; processedAt: string;
  /** Set on documents added through the persona wizard. */
  wizardDraftId?: string; fileName?: string; redactions?: number; originalKey?: string | null; sourceUrl?: string;
};
export const JOURNEY_STAGES = [
  ["need", "Recognize the need"], ["alignment", "Internal alignment"],
  ["consideration", "Consider solutions"], ["evaluation", "Evaluate vendors"],
  ["business-case", "Business case"], ["review", "Procurement & security"],
  ["decision", "Decision & sign-off"], ["implementation", "Implementation"], ["renewal", "Renewal & expansion"],
] as const;
