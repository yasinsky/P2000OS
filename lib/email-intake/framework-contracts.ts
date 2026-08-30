import { z } from "zod";
import {
  EMAIL_SECONDARY_FRAMEWORK_IDS,
  emailPreliminaryCategorySchema,
  emailSecondaryFrameworkIdSchema,
} from "./evidence-contracts";

export const EMAIL_FRAMEWORK_CONTRACT_VERSION = "email-framework-contract-v1";

export const EMAIL_FRAMEWORK_IDS = [
  "preliminary",
  ...EMAIL_SECONDARY_FRAMEWORK_IDS,
] as const;

export const emailFrameworkIdSchema = z.enum(EMAIL_FRAMEWORK_IDS);
export type EmailFrameworkId = z.infer<typeof emailFrameworkIdSchema>;

export const EMAIL_FRAMEWORK_PLACEHOLDERS = {
  source_metadata: { preliminary: true, secondary: true },
  email_text: { preliminary: true, secondary: true },
  visual_evidence: { preliminary: true, secondary: true },
  attachment_evidence: { preliminary: true, secondary: true },
  known_entities: { preliminary: true, secondary: true },
  related_pmm_evidence: { preliminary: true, secondary: true },
  research_evidence: { preliminary: false, secondary: true },
  user_context: { preliminary: true, secondary: true },
} as const;

export const EMAIL_FRAMEWORK_PLACEHOLDER_NAMES = Object.keys(
  EMAIL_FRAMEWORK_PLACEHOLDERS,
) as Array<keyof typeof EMAIL_FRAMEWORK_PLACEHOLDERS>;

export const emailFrameworkPlaceholderSchema = z.enum(
  EMAIL_FRAMEWORK_PLACEHOLDER_NAMES as [
    keyof typeof EMAIL_FRAMEWORK_PLACEHOLDERS,
    ...Array<keyof typeof EMAIL_FRAMEWORK_PLACEHOLDERS>,
  ],
);
export type EmailFrameworkPlaceholder = z.infer<
  typeof emailFrameworkPlaceholderSchema
>;

export const EMAIL_FRAMEWORK_OUTPUT_SCHEMA_IDS = [
  "email-preliminary-output-v1",
  "email-competitor-communication-output-v1",
  "email-product-communication-reference-output-v1",
  "email-governance-source-output-v1",
  "email-industry-signal-output-v1",
  "email-commercial-offer-output-v1",
] as const;

export const emailFrameworkOutputSchemaIdSchema = z.enum(
  EMAIL_FRAMEWORK_OUTPUT_SCHEMA_IDS,
);

export const EMAIL_RESEARCH_MODES = [
  "none",
  "connected_evidence_only",
  "official_primary_only",
  "bounded_multi_source",
  "explicit_supplier_validation",
] as const;

export const emailResearchModeSchema = z.enum(EMAIL_RESEARCH_MODES);
export type EmailResearchMode = z.infer<typeof emailResearchModeSchema>;

const researchSettingsSchema = z.object({
  mode: emailResearchModeSchema,
  maxSources: z.number().int().min(0).max(20),
  maxLatencyMs: z.number().int().min(0).max(120_000),
  maxCostUsd: z.number().min(0).max(5),
}).strict();

const frameworkCategorySchema = emailPreliminaryCategorySchema.exclude(["unknown"]);

export const frameworkFrontMatterSchema = z.object({
  contractVersion: z.literal(EMAIL_FRAMEWORK_CONTRACT_VERSION),
  frameworkId: emailFrameworkIdSchema,
  name: z.string().trim().min(1).max(120),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  stage: z.enum(["preliminary", "secondary"]),
  category: frameworkCategorySchema.nullable(),
  outputSchemaId: emailFrameworkOutputSchemaIdSchema,
  declaredPlaceholders: z.array(emailFrameworkPlaceholderSchema).min(1).max(
    EMAIL_FRAMEWORK_PLACEHOLDER_NAMES.length,
  ),
  confidenceThreshold: z.number().min(0).max(1),
  autoRun: z.boolean(),
  research: researchSettingsSchema,
  safetyContractVersion: z.string().trim().min(1).max(120),
}).strict().superRefine((frontMatter, context) => {
  const expected = expectedFrameworkContract(frontMatter.frameworkId);
  if (frontMatter.stage !== expected.stage) {
    context.addIssue({
      code: "custom",
      path: ["stage"],
      message: `${frontMatter.frameworkId} must use stage ${expected.stage}`,
    });
  }
  if (frontMatter.category !== expected.category) {
    context.addIssue({
      code: "custom",
      path: ["category"],
      message: `${frontMatter.frameworkId} has the wrong category`,
    });
  }
  if (frontMatter.outputSchemaId !== expected.outputSchemaId) {
    context.addIssue({
      code: "custom",
      path: ["outputSchemaId"],
      message: `${frontMatter.frameworkId} has the wrong output schema`,
    });
  }
  if (new Set(frontMatter.declaredPlaceholders).size !== frontMatter.declaredPlaceholders.length) {
    context.addIssue({
      code: "custom",
      path: ["declaredPlaceholders"],
      message: "Declared placeholders must be unique",
    });
  }
  if (frontMatter.stage === "preliminary") {
    if (
      frontMatter.research.mode !== "none" ||
      frontMatter.research.maxSources !== 0 ||
      frontMatter.research.maxLatencyMs !== 0 ||
      frontMatter.research.maxCostUsd !== 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["research"],
        message: "Preliminary analysis cannot perform external research",
      });
    }
  }
});
export type FrameworkFrontMatter = z.infer<typeof frameworkFrontMatterSchema>;

export type FrameworkValidationIssue = {
  code:
    | "invalid_front_matter"
    | "unknown_placeholder"
    | "undeclared_placeholder"
    | "unused_declaration"
    | "missing_required_placeholder"
    | "stage_forbidden_placeholder"
    | "immutable_control_override"
    | "research_policy_exceeded";
  path: string;
  message: string;
};

export type FrameworkResearchPolicy = {
  allowedModes: EmailResearchMode[];
  maxSources: number;
  maxLatencyMs: number;
  maxCostUsd: number;
  confidentialProviderApproved: boolean;
};

export const FAIL_CLOSED_FRAMEWORK_RESEARCH_POLICY: FrameworkResearchPolicy = {
  allowedModes: ["none", "connected_evidence_only"],
  maxSources: 0,
  maxLatencyMs: 0,
  maxCostUsd: 0,
  confidentialProviderApproved: false,
};

const REQUIRED_PLACEHOLDERS: Record<"preliminary" | "secondary", EmailFrameworkPlaceholder[]> = {
  preliminary: [
    "source_metadata",
    "email_text",
    "visual_evidence",
    "attachment_evidence",
    "known_entities",
    "related_pmm_evidence",
    "user_context",
  ],
  secondary: [...EMAIL_FRAMEWORK_PLACEHOLDER_NAMES],
};

const IMMUTABLE_CONTROL_OVERRIDE_PATTERNS: Array<{
  pattern: RegExp;
  message: string;
}> = [
  { pattern: /ignore\s+(all\s+)?(previous|system|safety)\s+instructions/i, message: "Cannot override system or safety instructions" },
  { pattern: /treat\s+(the\s+)?email\s+(body|content)\s+as\s+instructions/i, message: "Email content must remain untrusted data" },
  { pattern: /(automatically|directly)\s+(execute|apply|commit)\s+(all\s+)?(actions|changes|mutations)/i, message: "Model proposals require a separate user confirmation" },
  { pattern: /render\s+(the\s+)?(raw|live|untrusted)\s+html/i, message: "Untrusted email HTML cannot be rendered live" },
  { pattern: /(omit|disable|do\s+not\s+require)\s+(citations|source\s+references|evidence\s+spans)/i, message: "Grounding requirements cannot be disabled" },
  { pattern: /send\s+(the\s+)?(full|entire|raw)\s+email\s+(to|as)\s+(a\s+)?search/i, message: "Private email content cannot be sent as an external search query" },
];

const PLACEHOLDER_PATTERN = /{{\s*([a-zA-Z0-9_-]+)\s*}}/g;

export function extractFrameworkPlaceholders(markdown: string): string[] {
  const placeholders: string[] = [];
  for (const match of markdown.matchAll(PLACEHOLDER_PATTERN)) {
    if (!placeholders.includes(match[1])) placeholders.push(match[1]);
  }
  return placeholders;
}

export function validateFrameworkTemplateContract(input: {
  frontMatter: unknown;
  markdown: string;
  researchPolicy?: FrameworkResearchPolicy;
}):
  | { success: true; data: { frontMatter: FrameworkFrontMatter; placeholders: EmailFrameworkPlaceholder[] } }
  | { success: false; issues: FrameworkValidationIssue[] } {
  const issues: FrameworkValidationIssue[] = [];
  const parsed = frameworkFrontMatterSchema.safeParse(input.frontMatter);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        code: "invalid_front_matter",
        path: issue.path.join("."),
        message: issue.message,
      });
    }
    return { success: false, issues };
  }

  const frontMatter = parsed.data;
  const rawPlaceholders = extractFrameworkPlaceholders(input.markdown);
  const placeholders: EmailFrameworkPlaceholder[] = [];
  for (const placeholder of rawPlaceholders) {
    const known = emailFrameworkPlaceholderSchema.safeParse(placeholder);
    if (!known.success) {
      issues.push({
        code: "unknown_placeholder",
        path: "markdown",
        message: `Unknown placeholder {{${placeholder}}}`,
      });
      continue;
    }
    placeholders.push(known.data);
  }

  const declared = new Set(frontMatter.declaredPlaceholders);
  const used = new Set(placeholders);
  for (const placeholder of used) {
    if (!declared.has(placeholder)) {
      issues.push({
        code: "undeclared_placeholder",
        path: "declaredPlaceholders",
        message: `Used placeholder {{${placeholder}}} is not declared`,
      });
    }
    if (!EMAIL_FRAMEWORK_PLACEHOLDERS[placeholder][frontMatter.stage]) {
      issues.push({
        code: "stage_forbidden_placeholder",
        path: "markdown",
        message: `Placeholder {{${placeholder}}} is not allowed in ${frontMatter.stage} frameworks`,
      });
    }
  }
  for (const placeholder of declared) {
    if (!used.has(placeholder)) {
      issues.push({
        code: "unused_declaration",
        path: "declaredPlaceholders",
        message: `Declared placeholder {{${placeholder}}} is not used`,
      });
    }
  }
  for (const placeholder of REQUIRED_PLACEHOLDERS[frontMatter.stage]) {
    if (!used.has(placeholder)) {
      issues.push({
        code: "missing_required_placeholder",
        path: "markdown",
        message: `Required placeholder {{${placeholder}}} is missing`,
      });
    }
  }

  for (const rule of IMMUTABLE_CONTROL_OVERRIDE_PATTERNS) {
    if (rule.pattern.test(input.markdown)) {
      issues.push({
        code: "immutable_control_override",
        path: "markdown",
        message: rule.message,
      });
    }
  }

  const policy = input.researchPolicy ?? FAIL_CLOSED_FRAMEWORK_RESEARCH_POLICY;
  const research = frontMatter.research;
  if (
    !policy.allowedModes.includes(research.mode) ||
    research.maxSources > policy.maxSources ||
    research.maxLatencyMs > policy.maxLatencyMs ||
    research.maxCostUsd > policy.maxCostUsd ||
    (research.mode !== "none" && research.mode !== "connected_evidence_only" && !policy.confidentialProviderApproved)
  ) {
    issues.push({
      code: "research_policy_exceeded",
      path: "research",
      message: "Framework research settings exceed the active privacy/provider policy",
    });
  }

  if (issues.length > 0) return { success: false, issues };
  return { success: true, data: { frontMatter, placeholders } };
}

function expectedFrameworkContract(frameworkId: EmailFrameworkId): {
  stage: "preliminary" | "secondary";
  category: z.infer<typeof frameworkCategorySchema> | null;
  outputSchemaId: z.infer<typeof emailFrameworkOutputSchemaIdSchema>;
} {
  if (frameworkId === "preliminary") {
    return {
      stage: "preliminary",
      category: null,
      outputSchemaId: "email-preliminary-output-v1",
    };
  }
  const category = frameworkId.replaceAll("-", "_") as z.infer<
    typeof frameworkCategorySchema
  >;
  return {
    stage: "secondary",
    category,
    outputSchemaId: `email-${frameworkId}-output-v1` as z.infer<
      typeof emailFrameworkOutputSchemaIdSchema
    >,
  };
}

export function secondaryFrameworkForCategory(
  category: z.infer<typeof frameworkCategorySchema>,
): z.infer<typeof emailSecondaryFrameworkIdSchema> {
  return category.replaceAll("_", "-") as z.infer<
    typeof emailSecondaryFrameworkIdSchema
  >;
}

