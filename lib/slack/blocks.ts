import { SUGGESTED_LABELS, type CompanyCandidate, type FileDraft } from "../dataset-files";

/** Slack Block Kit messages for the intake conversation. Pure functions, no I/O. */

const MAX_OPTIONS = 100;

export const ACTIONS = { add: "intake_add", edit: "intake_edit", dismiss: "intake_dismiss", company: "intake_company", labels: "intake_labels" } as const;
export const EDIT_VIEW = "intake_edit_view";

/** Slack reads &, < and > as control characters in mrkdwn. */
export function escapeMrkdwn(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const plain = (text: string) => ({ type: "plain_text", text: text.slice(0, 75) || "-", emoji: false });
const option = (text: string, value: string) => ({ text: plain(text), value });
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } });

/** At most 100 options fit in a Slack menu; the recognised company is always among them. */
export function companyOptions(companies: CompanyCandidate[], selectedId: string | null) {
  const sorted = [...companies].sort((left, right) => left.name.localeCompare(right.name));
  const shown = sorted.slice(0, MAX_OPTIONS);
  const selected = selectedId ? sorted.find((company) => company.id === selectedId) : undefined;
  if (selected && !shown.includes(selected)) shown[shown.length - 1] = selected;
  return shown.map((company) => option(company.name, company.id));
}

export function labelOptions(draftLabels: string[]) {
  const labels = [...new Set([...SUGGESTED_LABELS, ...draftLabels.map((label) => label.trim()).filter(Boolean)])].slice(0, MAX_OPTIONS);
  return labels.map((label) => option(label, label.slice(0, 75)));
}

function summary(draft: FileDraft) {
  const facts = [
    escapeMrkdwn(draft.name), draft.type.toUpperCase(),
    `${draft.pages} ${draft.type === "pptx" ? "slide" : "page"}${draft.pages === 1 ? "" : "s"}`, `dated ${draft.date}`,
    ...(draft.sender ? [`from ${escapeMrkdwn(draft.sender)}`] : []),
  ];
  return `*${escapeMrkdwn(draft.title)}*\n${facts.join(" · ")}`;
}

/** The confirmation message: what was recognised, with company and labels the person can change. */
export function draftBlocks(draftId: string, draft: FileDraft, companies: CompanyCandidate[], note?: string): unknown[] {
  const options = companyOptions(companies, draft.companyId);
  const initialCompany = options.find((entry) => entry.value === draft.companyId);
  const labels = labelOptions(draft.labels);
  const initialLabels = labels.filter((entry) => draft.labels.some((label) => label.slice(0, 75) === entry.value));
  const blocks: unknown[] = [section(summary(draft))];
  if (draft.duplicate) {
    blocks.push(section(`:warning: This looks like *${escapeMrkdwn(draft.duplicate.title)}*, which is already in your Dataset (${draft.duplicate.kind === "exact" ? "same text" : "same title, sender and date"}).`));
  }
  if (draft.textReady === false) blocks.push(section(":warning: No readable text was found in this file. It can be added, but there is nothing to analyse yet."));
  blocks.push(options.length
    ? {
      type: "section", block_id: ACTIONS.company,
      text: { type: "mrkdwn", text: initialCompany ? "*Company* (recognised, please check)" : "*Company* (not recognised, please choose)" },
      accessory: { type: "static_select", action_id: ACTIONS.company, placeholder: plain("Choose a company"), options, ...(initialCompany ? { initial_option: initialCompany } : {}) },
    }
    : section("*Company*\nYou have no companies in PMM OS yet. Add one there first, then send the file again."));
  blocks.push({
    type: "section", block_id: ACTIONS.labels,
    text: { type: "mrkdwn", text: "*Labels*" },
    accessory: { type: "multi_static_select", action_id: ACTIONS.labels, placeholder: plain("Choose labels"), options: labels, ...(initialLabels.length ? { initial_options: initialLabels } : {}) },
  });
  if (note) blocks.push(section(`:warning: ${escapeMrkdwn(note)}`));
  blocks.push({
    type: "actions", block_id: "intake_decide",
    elements: [
      { type: "button", action_id: ACTIONS.add, style: "primary", text: plain("Add to Dataset"), value: draftId },
      { type: "button", action_id: ACTIONS.edit, text: plain("Edit details"), value: draftId },
      { type: "button", action_id: ACTIONS.dismiss, text: plain("Dismiss"), value: draftId },
    ],
  });
  return blocks;
}

export function textBlocks(text: string): unknown[] {
  return [section(text)];
}

export function linkPromptBlocks(url: string): unknown[] {
  return [
    section("I do not know which PMM OS account is yours yet. Open the link while signed in to PMM OS and confirm, then send the file again. The link works once and expires in 15 minutes."),
    { type: "actions", elements: [{ type: "button", text: plain("Link my PMM OS account"), url, style: "primary" }] },
  ];
}

export function editModal(draftId: string, draft: FileDraft) {
  return {
    type: "modal", callback_id: EDIT_VIEW, private_metadata: draftId,
    title: plain("Edit details"), submit: plain("Save"), close: plain("Cancel"),
    blocks: [
      { type: "input", block_id: "title", label: plain("Title"), element: { type: "plain_text_input", action_id: "value", initial_value: draft.title.slice(0, 300), max_length: 300 } },
      { type: "input", block_id: "date", label: plain("Document date"), element: { type: "datepicker", action_id: "value", ...(/^\d{4}-\d{2}-\d{2}$/.test(draft.date) ? { initial_date: draft.date } : {}) } },
    ],
  };
}

type StateValues = Record<string, Record<string, { selected_option?: { value?: string } | null; selected_options?: { value?: string }[] | null; value?: string | null; selected_date?: string | null }>>;

/** Company and labels as they stand in the message when a button is pressed; the draft's values when Slack sends none. */
export function readSelections(values: unknown, draft: FileDraft): { companyId: string | null; labels: string[] } {
  const state = (values && typeof values === "object" ? values : {}) as StateValues;
  const company = state[ACTIONS.company]?.[ACTIONS.company];
  const labels = state[ACTIONS.labels]?.[ACTIONS.labels];
  return {
    companyId: company ? company.selected_option?.value ?? null : draft.companyId,
    labels: labels ? (labels.selected_options ?? []).map((entry) => entry.value ?? "").filter(Boolean) : draft.labels,
  };
}

export function readEditSubmission(values: unknown): { title: string; date: string | null } {
  const state = (values && typeof values === "object" ? values : {}) as StateValues;
  return { title: (state.title?.value?.value ?? "").trim().slice(0, 300), date: state.date?.value?.selected_date ?? null };
}
