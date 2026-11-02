import { CI_TAXONOMY, type CiTaxonomySlug } from "./types";

// Plain-language guide to the controlled classification labels: what a label means, who reads
// it and what it changes. Shown beside the checkboxes so a tag is a decision, not a guess.

export type ClassificationGuide = {
  meaning: string;
  audience: string;
  product: string;
  sales: string;
  business: string;
};

export const CLASSIFICATION_GROUPS: Array<{ id: string; title: string; hint: string; slugs: CiTaxonomySlug[] }> = [
  { id: "offer", title: "What they sell", hint: "The offer itself and how it is presented.", slugs: ["product", "pricing", "packaging", "positioning", "messaging", "audience", "launch"] },
  { id: "moves", title: "Company moves", hint: "Who they work with, hire and buy.", slugs: ["partnership", "hiring", "leadership", "acquisition", "funding"] },
  { id: "trust", title: "Capability and trust", hint: "Proof that supports or weakens their claims.", slugs: ["technology", "security", "compliance", "customer-story", "thought-leadership"] },
  { id: "regulatory", title: "Standards and regulation", hint: "For regulators and industry bodies.", slugs: ["publication", "standards-guidance", "consultation", "regulatory-announcement", "affiliation", "related-entity", "event-deadline"] },
];

export const CLASSIFICATION_GUIDE: Record<CiTaxonomySlug, ClassificationGuide> = {
  product: { meaning: "Features, capabilities or integrations.", audience: "Product, PMM", product: "Feeds the feature gap view.", sales: "Source for capability comparisons.", business: "Shows where they invest." },
  pricing: { meaning: "Prices, plans, discounts or free tiers.", audience: "Sales, Finance, PMM", product: "Informs packaging limits.", sales: "Needed to handle price objections.", business: "Signals margin and market pressure." },
  packaging: { meaning: "How features are grouped into plans or editions.", audience: "Product, PMM", product: "Shows which features they gate.", sales: "Explains what a buyer gets at each tier.", business: "Indicates upsell strategy." },
  positioning: { meaning: "The category and value they claim to own.", audience: "PMM, Sales, Leadership", product: "Shows the story you compete with.", sales: "Feeds battlecard 'how they pitch'.", business: "Reveals who they target next." },
  messaging: { meaning: "Specific words, taglines and proof points.", audience: "PMM, Content", product: "Little direct effect.", sales: "Lets reps answer their claims.", business: "Tracks narrative shifts." },
  audience: { meaning: "Who they say they serve: segments, roles, industries.", audience: "PMM, Sales", product: "Shows segments they prioritise.", sales: "Shows where deals will overlap.", business: "Reveals market expansion." },
  launch: { meaning: "A new release, version or announcement.", audience: "Product, PMM, Sales", product: "Triggers a roadmap check.", sales: "Fresh talking points for the field.", business: "Marks competitor momentum." },
  partnership: { meaning: "Alliances, integrations with partners, resellers.", audience: "Leadership, Sales", product: "Shows ecosystem you must match.", sales: "Partner-led deals to watch.", business: "Signals channel strategy." },
  hiring: { meaning: "Job posts and team growth.", audience: "Leadership", product: "Hints at upcoming capabilities.", sales: "Little direct effect.", business: "Early signal of investment areas." },
  leadership: { meaning: "Executive changes and appointments.", audience: "Leadership", product: "Little direct effect.", sales: "Context for account conversations.", business: "May precede a strategy change." },
  acquisition: { meaning: "Mergers, purchases and divestments.", audience: "Leadership, Product", product: "Capabilities arriving by purchase.", sales: "Expect bundled offers.", business: "Consolidation changes the market." },
  funding: { meaning: "Investment rounds, listings, financial results.", audience: "Leadership, Finance", product: "Little direct effect.", sales: "Stability argument in deals.", business: "Shows their capacity to invest." },
  technology: { meaning: "Architecture, AI use, platform choices.", audience: "Product, Engineering", product: "Technical differentiation to track.", sales: "Fuels technical comparisons.", business: "Shows long-term capability." },
  security: { meaning: "Certifications, audits and data protection claims.", audience: "Sales, Security, Legal", product: "Requirements you may need to meet.", sales: "Often a deal blocker or enabler.", business: "Risk and trust position." },
  compliance: { meaning: "Regulatory frameworks they support.", audience: "Sales, Compliance, Product", product: "Support you may need to add.", sales: "Key in regulated buyers' checklists.", business: "Opens or closes regulated markets." },
  "customer-story": { meaning: "Named customers, case studies, testimonials.", audience: "Sales, PMM", product: "Shows use cases that work for them.", sales: "Accounts to avoid or win.", business: "Proof of traction." },
  "thought-leadership": { meaning: "Opinion pieces, research and webinars.", audience: "PMM, Content", product: "Little direct effect.", sales: "Topics buyers are hearing.", business: "Shows the narrative they push." },
  publication: { meaning: "Published reports or documents.", audience: "Research, PMM", product: "Reference material.", sales: "Citable sources.", business: "Background knowledge." },
  "standards-guidance": { meaning: "Standards or official guidance.", audience: "Compliance, Product", product: "May create requirements.", sales: "Buyers will ask about it.", business: "Shapes the market rules." },
  consultation: { meaning: "Open consultations and calls for input.", audience: "Compliance, Leadership", product: "Early warning of rule changes.", sales: "Prepare buyers early.", business: "Chance to influence outcomes." },
  "regulatory-announcement": { meaning: "Binding regulatory notices.", audience: "Compliance, Leadership", product: "Likely requirement changes.", sales: "Urgency driver for buyers.", business: "Direct compliance obligations." },
  affiliation: { meaning: "Membership of industry groups.", audience: "Research", product: "Little direct effect.", sales: "Credibility marker.", business: "Shows network and influence." },
  "related-entity": { meaning: "Bodies connected to the organisation.", audience: "Research", product: "Little direct effect.", sales: "Context only.", business: "Maps the ecosystem." },
  "event-deadline": { meaning: "Dated events and compliance deadlines.", audience: "Compliance, PMM, Sales", product: "Plan deliverables by the date.", sales: "Time-bound outreach reason.", business: "Fixed dates drive demand." },
};

export const classificationLabel = (slug: string) => CI_TAXONOMY.find(([id]) => id === slug)?.[1] ?? slug;
