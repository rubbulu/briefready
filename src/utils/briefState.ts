import type {
  AnalysisResult,
  BriefFieldKey,
  BriefFields,
  BriefFieldState,
  BriefState,
  ChecklistItem,
  QuestionItem,
  ReviewStatus,
  UniversalFieldKey,
} from '../types/brief.ts';

export const UNIVERSAL_BRIEF_FIELDS: BriefFieldKey[] = [
  'deliverables',
  'scope',
  'requirements',
  'deadline',
  'budget',
  'materialsSuppliedBy',
  'revisionsAndApproval',
  'definitionOfDone',
];

export const BRIEF_FIELD_TO_UNIVERSAL_KEY: Record<BriefFieldKey, UniversalFieldKey> = {
  project: 'deliverable',
  deliverables: 'deliverable',
  scope: 'scope',
  requirements: 'requirements',
  deadline: 'deadline',
  budget: 'budget',
  materialsSuppliedBy: 'materials',
  revisionsAndApproval: 'revisions',
  definitionOfDone: 'definitionOfDone',
};

export const UNIVERSAL_KEY_TO_BRIEF_FIELD: Record<UniversalFieldKey, BriefFieldKey> = {
  deliverable: 'deliverables',
  scope: 'scope',
  requirements: 'requirements',
  deadline: 'deadline',
  budget: 'budget',
  materials: 'materialsSuppliedBy',
  revisions: 'revisionsAndApproval',
  definitionOfDone: 'definitionOfDone',
};

const VALID_BRIEF_KEYS: BriefFieldKey[] = [
  'project',
  'deliverables',
  'scope',
  'requirements',
  'deadline',
  'budget',
  'materialsSuppliedBy',
  'revisionsAndApproval',
  'definitionOfDone',
];

export function sanitizeBriefFieldKey(val?: string | null): BriefFieldKey | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (VALID_BRIEF_KEYS.includes(trimmed as BriefFieldKey)) {
    return trimmed as BriefFieldKey;
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'deliverable') return 'deliverables';
  if (lower === 'materials') return 'materialsSuppliedBy';
  if (lower === 'revisions') return 'revisionsAndApproval';
  if (lower === 'definitionofdone' || lower === 'definition_of_done') {
    return 'definitionOfDone';
  }
  return null;
}

function isConfirmedValue(val?: string | null): boolean {
  const cleaned = val?.trim() ?? '';
  return cleaned.length > 0 && cleaned.toLowerCase() !== 'to be confirmed';
}

export function buildInitialBriefState(res: AnalysisResult): BriefState {
  const state = {} as BriefState;

  for (const key of VALID_BRIEF_KEYS) {
    const rawValue = res.brief[key]?.trim() || 'To be confirmed';
    const uKey = BRIEF_FIELD_TO_UNIVERSAL_KEY[key];

    const matchingClear = res.items.find(
      (item) =>
        item.universalKey === uKey &&
        item.status === 'clear' &&
        Boolean(item.quote?.trim()),
    );
    const matchingUnclear = res.items.find(
      (item) => item.universalKey === uKey && item.status === 'unclear',
    );

    let status: ReviewStatus = 'missing';
    let quote: string | undefined;

    if (isConfirmedValue(rawValue)) {
      status = 'clear';
      quote = matchingClear?.quote || undefined;
    } else if (matchingUnclear) {
      status = 'unclear';
      quote = matchingUnclear.quote || undefined;
    } else {
      status = 'missing';
      quote = undefined;
    }

    const fieldState: BriefFieldState = {
      value: isConfirmedValue(rawValue) ? rawValue : 'To be confirmed',
      status,
      source: 'client-quote',
      quote,
    };
    state[key] = fieldState;
  }

  return state;
}

export function briefStateToFields(state: BriefState): BriefFields {
  return {
    project: state.project.value,
    deliverables: state.deliverables.value,
    scope: state.scope.value,
    requirements: state.requirements.value,
    deadline: state.deadline.value,
    budget: state.budget.value,
    materialsSuppliedBy: state.materialsSuppliedBy.value,
    revisionsAndApproval: state.revisionsAndApproval.value,
    definitionOfDone: state.definitionOfDone.value,
  };
}

export function getBriefFieldCounts(state: BriefState): {
  confirmedCount: number;
  clientVerifiedCount: number;
  userEnteredCount: number;
} {
  let confirmedCount = 0;
  let clientVerifiedCount = 0;
  let userEnteredCount = 0;

  for (const key of UNIVERSAL_BRIEF_FIELDS) {
    const field = state[key];
    if (field.status === 'clear') {
      confirmedCount += 1;
      if (field.source === 'user-entered') {
        userEnteredCount += 1;
      } else {
        clientVerifiedCount += 1;
      }
    }
  }

  return { confirmedCount, clientVerifiedCount, userEnteredCount };
}

function matchBriefKeysFromText(text: string): BriefFieldKey[] {
  const lower = text.toLowerCase();
  const keys = new Set<BriefFieldKey>();

  if (/\b(budget|price|pricing|cost|fee|rate|quote)\b/.test(lower)) {
    keys.add('budget');
  }
  if (/\b(deadline|launch date|target date|timeline|due date|speed|quickly|schedule)\b/.test(lower)) {
    keys.add('deadline');
  }
  if (/\b(revision|revisions|approv|sign-?off)\b/.test(lower)) {
    keys.add('revisionsAndApproval');
  }
  if (/\b(material|materials|photo|photos|copy|menu text|content|assets|brand assets|files)\b/.test(lower)) {
    keys.add('materialsSuppliedBy');
  }
  if (/\b(definition of done|done criteria|acceptance|launch checklist|complete|completion)\b/.test(lower)) {
    keys.add('definitionOfDone');
  }
  if (/\b(deliverable|deliverables)\b/.test(lower)) {
    keys.add('deliverables');
  }
  if (/\b(scope|online ordering|feature|features|pages|page count|guests|quantity)\b/.test(lower)) {
    keys.add('scope');
  }
  if (/\b(requirement|requirements|style|design style|website style|hosting|domain|payment|constraint)\b/.test(lower)) {
    keys.add('requirements');
  }

  return Array.from(keys);
}

export function inferTargetFieldsForQuestion(q: QuestionItem): BriefFieldKey[] {
  const explicit = sanitizeBriefFieldKey(q.targetField);
  if (explicit) return [explicit];

  const fromResolves = matchBriefKeysFromText(q.resolvesField || '');
  if (fromResolves.length > 0) return fromResolves;

  return matchBriefKeysFromText(q.question || '');
}

export function isQuestionAnsweredByBrief(
  q: QuestionItem,
  briefState: BriefState,
): boolean {
  const targets = inferTargetFieldsForQuestion(q);
  if (targets.length === 0) return false;

  if (q.needsCheck) {
    // A conflict / "Needs a check" question stays relevant while its target field is clear;
    // if the user clears that field back to missing, the check warning is no longer relevant.
    return targets.every((k) => briefState[k].status !== 'clear');
  }

  return targets.every((k) => {
    const field = briefState[k];
    if (field.status !== 'clear') return false;
    if (field.source === 'user-entered') return true;
    // If a client-quoted summary explicitly still notes a sub-detail is "to be confirmed",
    // keep sub-questions unless the user confirmed/edited the field themselves.
    return !field.value.toLowerCase().includes('to be confirmed');
  });
}

export const DEFAULT_FIELD_QUESTIONS: Record<
  BriefFieldKey,
  { priority: 1 | 2 | 3; resolvesField: string; question: string }
> = {
  project: {
    priority: 1,
    resolvesField: 'Project',
    question: 'What is the overall name or main goal for this project?',
  },
  deliverables: {
    priority: 1,
    resolvesField: 'Deliverables',
    question: 'What exact final deliverables should be handed over at the end of the project?',
  },
  scope: {
    priority: 1,
    resolvesField: 'Scope',
    question: 'Could you confirm the exact pages, features, or items included in scope?',
  },
  requirements: {
    priority: 2,
    resolvesField: 'Requirements',
    question: 'Are there any technical, hosting, style, or functional requirements we must follow?',
  },
  deadline: {
    priority: 1,
    resolvesField: 'Deadline',
    question: 'What is your target launch or delivery date?',
  },
  budget: {
    priority: 1,
    resolvesField: 'Budget',
    question: 'What is your budget range for this project?',
  },
  materialsSuppliedBy: {
    priority: 2,
    resolvesField: 'Materials',
    question: 'Which photos, copy, or brand materials will you supply, and by when?',
  },
  revisionsAndApproval: {
    priority: 3,
    resolvesField: 'Revisions & Approval',
    question: 'How many revision rounds should be included, and who gives final sign-off?',
  },
  definitionOfDone: {
    priority: 2,
    resolvesField: 'Definition of done',
    question: 'What final checks or criteria mark this project as completely done?',
  },
};

export function buildSafeQuestionsForState(briefState: BriefState): QuestionItem[] {
  const result: QuestionItem[] = [];
  for (const key of UNIVERSAL_BRIEF_FIELDS) {
    const field = briefState[key];
    if (field.status === 'clear') continue;
    const def = DEFAULT_FIELD_QUESTIONS[key];
    result.push({
      id: `safe-q-${key}`,
      priority: def.priority,
      resolvesField: def.resolvesField,
      targetField: key,
      question: def.question,
      included: true,
    });
  }
  return result.sort((a, b) => a.priority - b.priority);
}

export function syncQuestionsWithBriefState(params: {
  currentQuestions: QuestionItem[];
  baselineQuestions: QuestionItem[];
  briefState: BriefState;
  editedFieldKey?: BriefFieldKey;
}): QuestionItem[] {
  const { currentQuestions, baselineQuestions, briefState, editedFieldKey } = params;

  // 1. Keep only questions whose target fields are not yet resolved (and drop stale needsCheck for an edited field until recompute checks the new value)
  const kept = currentQuestions.filter((q) => {
    if (editedFieldKey && q.needsCheck) {
      const targets = inferTargetFieldsForQuestion(q);
      if (targets.includes(editedFieldKey)) {
        return false;
      }
    }
    if (editedFieldKey) {
      const editedField = briefState[editedFieldKey];
      if (
        editedField?.status === 'unclear' &&
        editedField.needsCheck &&
        editedField.followUpQuestion &&
        !editedField.userUnchecked &&
        inferTargetFieldsForQuestion(q).includes(editedFieldKey)
      ) {
        // Replaced by shorter follow-up question for this field
        return false;
      }
    }
    return !isQuestionAnsweredByBrief(q, briefState);
  });

  // 2. If any universal field is currently missing/unclear and has NO question covering it
  //    (e.g. user cleared a field they previously filled), bring its question back,
  //    or insert the shorter follow-up question when a readable field failed field-level check.
  const result = [...kept];
  for (const key of UNIVERSAL_BRIEF_FIELDS) {
    const field = briefState[key];
    if (field.status === 'clear') continue;

    if (
      field.status === 'unclear' &&
      field.needsCheck &&
      field.followUpQuestion &&
      !field.userUnchecked
    ) {
      const filtered = result.filter(
        (q) => !inferTargetFieldsForQuestion(q).includes(key),
      );
      result.length = 0;
      result.push(...filtered);
      const fallback = DEFAULT_FIELD_QUESTIONS[key];
      result.push({
        id: `followup-${key}`,
        priority: 1,
        resolvesField: fallback.resolvesField,
        targetField: key,
        question: field.followUpQuestion,
        included: true,
        needsCheck: true,
        checkReason: `Needs a check: "${field.value}"`,
      });
      continue;
    }

    const alreadyCovered = result.some(
      (q) => !q.needsCheck && inferTargetFieldsForQuestion(q).includes(key),
    );
    if (alreadyCovered) continue;

    const baselineMatch = baselineQuestions.find(
      (q) =>
        !q.needsCheck &&
        inferTargetFieldsForQuestion(q).includes(key) &&
        !isQuestionAnsweredByBrief(q, briefState),
    );

    if (baselineMatch) {
      result.push({ ...baselineMatch, included: true });
    } else {
      const fallback = DEFAULT_FIELD_QUESTIONS[key];
      result.push({
        id: `restored-${key}`,
        priority: fallback.priority,
        resolvesField: fallback.resolvesField,
        targetField: key,
        question: fallback.question,
        included: true,
      });
    }
  }

  const seenIds = new Set<string>();
  const deduped = result.filter((q) => {
    if (seenIds.has(q.id)) return false;
    seenIds.add(q.id);
    return true;
  });

  return deduped.sort((a, b) => a.priority - b.priority);
}

const BRIEF_FIELD_DISPLAY_LABELS: Record<BriefFieldKey, string> = {
  project: 'Project',
  deliverables: 'Deliverables',
  scope: 'Scope',
  requirements: 'Requirements',
  deadline: 'Deadline',
  budget: 'Budget',
  materialsSuppliedBy: 'Materials',
  revisionsAndApproval: 'Revisions & approval',
  definitionOfDone: 'Definition of done',
};

export function syncChecklistWithUserEdit(
  checklist: ChecklistItem[],
  fieldKey: BriefFieldKey,
  nextFieldState: BriefFieldState,
  baselineChecklist: ChecklistItem[],
): ChecklistItem[] {
  const uKey = BRIEF_FIELD_TO_UNIVERSAL_KEY[fieldKey];
  const label = BRIEF_FIELD_DISPLAY_LABELS[fieldKey];
  const userChecklistId = `chk-user-${fieldKey}`;
  const lowerLabel = label.toLowerCase();

  // Match either our user-synced checklist item or an existing item mentioning the same field concept
  const matchIdx = checklist.findIndex(
    (c) =>
      c.id === userChecklistId ||
      c.text.toLowerCase().includes(lowerLabel) ||
      (fieldKey === 'materialsSuppliedBy' &&
        (c.text.toLowerCase().includes('photo') ||
          c.text.toLowerCase().includes('content') ||
          c.text.toLowerCase().includes('material'))) ||
      (fieldKey === 'revisionsAndApproval' &&
        (c.text.toLowerCase().includes('revision') ||
          c.text.toLowerCase().includes('approv'))) ||
      (fieldKey === 'definitionOfDone' &&
        (c.text.toLowerCase().includes('definition of done') ||
          c.text.toLowerCase().includes('launch'))),
  );

  if (nextFieldState.status === 'clear' && nextFieldState.source === 'user-entered') {
    const newText = `${label}: ${nextFieldState.value.trim()}`;
    if (matchIdx >= 0) {
      return checklist.map((item, i) =>
        i === matchIdx
          ? {
              ...item,
              group: 'must_have',
              text: newText,
              sourceQuote: undefined,
              source: 'user-entered',
            }
          : item,
      );
    }
    return [
      ...checklist,
      {
        id: userChecklistId,
        group: 'must_have',
        text: newText,
        checked: false,
        sourceQuote: undefined,
        source: 'user-entered',
      },
    ];
  }

  if (nextFieldState.status === 'unclear' && nextFieldState.source === 'user-entered') {
    const newText = `${label}: ${nextFieldState.value.trim()} — Needs a check`;
    if (matchIdx >= 0) {
      return checklist.map((item, i) =>
        i === matchIdx
          ? {
              ...item,
              group: 'needs_confirmation',
              text: newText,
              sourceQuote: undefined,
              source: 'user-entered',
            }
          : item,
      );
    }
    return [
      ...checklist,
      {
        id: userChecklistId,
        group: 'needs_confirmation',
        text: newText,
        checked: false,
        sourceQuote: undefined,
        source: 'user-entered',
      },
    ];
  }

  // If field was cleared back to missing
  if (nextFieldState.status === 'missing') {
    const baseItem = baselineChecklist.find(
      (c) =>
        c.text.toLowerCase().includes(lowerLabel) ||
        (uKey === 'budget' && c.text.toLowerCase().includes('budget')),
    );
    if (matchIdx >= 0) {
      if (baseItem) {
        return checklist.map((item, i) =>
          i === matchIdx ? { ...baseItem, checked: item.checked } : item,
        );
      }
      return checklist.map((item, i) =>
        i === matchIdx
          ? {
              ...item,
              group: 'still_to_decide',
              text: `Confirm ${lowerLabel} — To be confirmed`,
              sourceQuote: undefined,
              source: 'user-entered',
            }
          : item,
      );
    }
  }

  return checklist;
}
