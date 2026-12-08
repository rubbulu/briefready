import type {
  AnalysisResult,
  BriefFields,
  ChecklistGroup,
  ChecklistItem,
  HighlightSpan,
  QuestionItem,
  ReviewItem,
  TextSegment,
  UniversalFieldKey,
} from '../types/brief.ts';

export const MIN_QUOTE_WORDS = 3;

export const UNIVERSAL_FIELDS: { key: UniversalFieldKey; label: string }[] = [
  { key: 'deliverable', label: 'Deliverable' },
  { key: 'scope', label: 'Scope' },
  { key: 'requirements', label: 'Requirements' },
  { key: 'deadline', label: 'Deadline' },
  { key: 'budget', label: 'Budget' },
  { key: 'materials', label: 'Materials supplied by' },
  { key: 'revisions', label: 'Revisions and approval' },
  { key: 'definitionOfDone', label: 'Definition of done' },
];

const TO_BE_CONFIRMED = 'To be confirmed';

interface NormalizedWithMap {
  normalized: string;
  indexMap: number[];
}

function normalizeChar(ch: string): string {
  if (ch === '\u2018' || ch === '\u2019' || ch === '\u2032') return "'";
  if (ch === '\u201C' || ch === '\u201D' || ch === '\u2033') return '"';
  if (ch === '\u2013' || ch === '\u2014') return '-';
  return ch.toLowerCase();
}

export function countQuoteWords(quote: string): number {
  const cleaned = quote.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter((token) => /[a-z0-9\p{L}\p{N}]/iu.test(token)).length;
}

/**
 * Normalizes whitespace and character casing while tracking every character's
 * original string index so verified quotes highlight accurately in the raw text.
 */
export function normalizeWithIndexMap(raw: string): NormalizedWithMap {
  let normalized = '';
  const indexMap: number[] = [];
  let inWhitespace = true;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (!inWhitespace) {
        normalized += ' ';
        indexMap.push(i);
        inWhitespace = true;
      }
    } else {
      normalized += normalizeChar(ch);
      indexMap.push(i);
      inWhitespace = false;
    }
  }

  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    indexMap.pop();
  }

  return { normalized, indexMap };
}

export function normalizeQuoteForSearch(quote: string): string {
  return normalizeWithIndexMap(quote.trim()).normalized;
}

export interface QuoteMatch {
  found: boolean;
  start: number;
  end: number;
  matchedText: string;
}

/**
 * Verifies whether `quote` appears verbatim (case-insensitive, whitespace-normalized)
 * inside `sourceText`, returning raw start/end offsets when found.
 */
export function findVerifiedQuoteInText(
  quote: string,
  sourceText: string,
): QuoteMatch {
  const cleanQuote = typeof quote === 'string' ? quote.trim() : '';
  if (!cleanQuote || typeof sourceText !== 'string' || !sourceText) {
    return { found: false, start: -1, end: -1, matchedText: '' };
  }

  const normSource = normalizeWithIndexMap(sourceText);
  const normQuote = normalizeQuoteForSearch(cleanQuote);

  if (!normQuote) {
    return { found: false, start: -1, end: -1, matchedText: '' };
  }

  const idx = normSource.normalized.indexOf(normQuote);
  if (idx === -1) {
    return { found: false, start: -1, end: -1, matchedText: '' };
  }

  const start = normSource.indexMap[idx];
  const lastNormIdx = idx + normQuote.length - 1;
  const end = normSource.indexMap[lastNormIdx] + 1;

  return {
    found: true,
    start,
    end,
    matchedText: sourceText.slice(start, end),
  };
}

function inferUniversalKey(pointText: string): UniversalFieldKey | null {
  if (typeof pointText !== 'string' || !pointText) return null;
  const lower = pointText.toLowerCase();
  if (lower.includes('website for') || lower.includes('logo for') || lower.includes('party for') || lower.includes('deliverable') || lower.includes('project')) {
    return 'deliverable';
  }
  if (lower.includes('page') || lower.includes('scope') || lower.includes('quantity') || lower.includes('guests') || lower.includes('online ordering')) {
    return 'scope';
  }
  if (lower.includes('style') || lower.includes('requirement') || lower.includes('constraint') || lower.includes('hosting') || lower.includes('domain') || lower.includes('payment')) {
    return 'requirements';
  }
  if (lower.includes('deadline') || lower.includes('launch') || lower.includes('before ') || lower.includes('next week') || lower.includes('timeline') || lower.includes('speed')) {
    return 'deadline';
  }
  if (lower.includes('budget') || lower.includes('price') || lower.includes('cost')) {
    return 'budget';
  }
  if (lower.includes('photo') || lower.includes('material') || lower.includes('content') || lower.includes('menu text') || lower.includes('copy')) {
    return 'materials';
  }
  if (lower.includes('revision') || lower.includes('approv')) {
    return 'revisions';
  }
  if (lower.includes('definition of done') || lower.includes('acceptance')) {
    return 'definitionOfDone';
  }
  return null;
}

function buildChecklistFromItems(
  items: ReviewItem[],
  existingChecklist?: ChecklistItem[],
): ChecklistItem[] {
  const existingByText = new Map<string, ChecklistItem>();
  for (const c of existingChecklist ?? []) {
    if (c && typeof c.text === 'string' && c.text.trim()) {
      existingByText.set(c.text.toLowerCase(), c);
    }
  }

  const result: ChecklistItem[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    let group: ChecklistGroup = 'still_to_decide';
    let text = item.actionLabel?.trim() || item.point;

    if (item.status === 'clear') {
      group = 'must_have';
    } else if (item.status === 'unclear') {
      group = 'needs_confirmation';
      if (!text.toLowerCase().includes('to be confirmed')) {
        text = `${text} — To be confirmed`;
      }
    } else {
      group = 'still_to_decide';
      if (!text.toLowerCase().includes('to be confirmed')) {
        text = `${text} — To be confirmed`;
      }
    }

    const dedupeKey = `${group}:${text.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const prev = existingByText.get(text.toLowerCase());
    result.push({
      id: `chk-${item.id}`,
      group,
      text,
      checked: prev ? prev.checked : false,
      sourceQuote: item.status === 'clear' ? item.quote : undefined,
    });
  }

  return result;
}

/**
 * Code-level Golden Rule verifier:
 * 1. Checks every Clear and Unclear point's quote against originalText (and replyText).
 * 2. Requires every quote to be at least 3 words and verbatim in the source text.
 * 3. Downgrades any failed or <3-word quote to `missing` with `"quote not verified"` and removes the quote.
 * 4. Ensures unconfirmed universal fields in `brief` say `"To be confirmed"`.
 * 5. Ensures checklist Must Have items come strictly from verified Clear points.
 */
export function verifyAnalysisResult(
  raw: AnalysisResult,
  originalText: string,
  replyText = '',
): AnalysisResult {
  let verifiedCount = 0;
  let attemptedCount = 0;
  let downgradedCount = 0;

  const safeItems = Array.isArray(raw?.items) ? raw.items : [];
  const safeOriginal = typeof originalText === 'string' ? originalText : '';
  const safeReply = typeof replyText === 'string' ? replyText : '';

  const verifiedItems: ReviewItem[] = safeItems.map((rawItem, idx) => {
    const item: ReviewItem = {
      id: typeof rawItem?.id === 'string' && rawItem.id ? rawItem.id : `item-${idx + 1}`,
      point: typeof rawItem?.point === 'string' ? rawItem.point : 'Unspecified point',
      universalKey: rawItem?.universalKey ?? null,
      status:
        rawItem?.status === 'clear' || rawItem?.status === 'unclear'
          ? rawItem.status
          : 'missing',
      quote: typeof rawItem?.quote === 'string' ? rawItem.quote : '',
      secondaryQuote:
        typeof rawItem?.secondaryQuote === 'string' ? rawItem.secondaryQuote : undefined,
      why: typeof rawItem?.why === 'string' ? rawItem.why : '',
      question: typeof rawItem?.question === 'string' ? rawItem.question : undefined,
      questionPriority: rawItem?.questionPriority,
      actionLabel:
        typeof rawItem?.actionLabel === 'string' ? rawItem.actionLabel : undefined,
      isContradiction: Boolean(rawItem?.isContradiction),
    };
    const universalKey = item.universalKey ?? inferUniversalKey(item.point);

    if (item.status === 'missing') {
      return {
        ...item,
        universalKey,
        quote: '',
        secondaryQuote: undefined,
        quoteVerified: undefined,
      };
    }

    attemptedCount += 1;
    const primaryInReply = safeReply
      ? findVerifiedQuoteInText(item.quote, safeReply)
      : { found: false, start: -1, end: -1, matchedText: '' };
    const primaryInOriginal = findVerifiedQuoteInText(item.quote, safeOriginal);

    const primaryMatch = primaryInReply.found ? primaryInReply : primaryInOriginal;
    const primarySource: 'original' | 'reply' | undefined = primaryInReply.found
      ? 'reply'
      : primaryInOriginal.found
        ? 'original'
        : undefined;

    const primaryWordCount = primaryMatch.found
      ? countQuoteWords(primaryMatch.matchedText)
      : 0;

    let secondaryOk = true;
    let secondaryMatchedText = item.secondaryQuote;
    let secondarySource: 'original' | 'reply' | undefined;

    if (item.secondaryQuote && item.secondaryQuote.trim()) {
      const secReply = safeReply
        ? findVerifiedQuoteInText(item.secondaryQuote, safeReply)
        : { found: false, start: -1, end: -1, matchedText: '' };
      const secOrig = findVerifiedQuoteInText(item.secondaryQuote, safeOriginal);
      const secMatch = secReply.found ? secReply : secOrig;
      if (!secMatch.found || countQuoteWords(secMatch.matchedText) < MIN_QUOTE_WORDS) {
        secondaryOk = false;
      } else {
        secondaryMatchedText = secMatch.matchedText;
        secondarySource = secReply.found ? 'reply' : 'original';
      }
    }

    if (!primaryMatch.found || primaryWordCount < MIN_QUOTE_WORDS || !secondaryOk) {
      downgradedCount += 1;
      const reasonDetail = !primaryMatch.found
        ? 'Quote not found verbatim in the client text.'
        : `Quote had fewer than ${MIN_QUOTE_WORDS} words.`;
      const baseWhy = item.why?.trim() ? `${item.why.trim()} ` : '';
      return {
        ...item,
        universalKey,
        status: 'missing',
        quote: '',
        secondaryQuote: undefined,
        quoteVerified: false,
        unverifiedNotice: 'quote not verified',
        why: `${baseWhy}(quote not verified: ${reasonDetail})`,
      };
    }

    verifiedCount += 1;
    return {
      ...item,
      universalKey,
      quote: primaryMatch.matchedText,
      secondaryQuote: secondaryMatchedText,
      quoteVerified: true,
      quoteSource: primarySource,
      secondaryQuoteSource: secondarySource,
      unverifiedNotice: undefined,
    };
  });

  // Compute which of the 8 universal fields have at least one verified Clear point
  const clearKeys = new Set<UniversalFieldKey>();
  for (const item of verifiedItems) {
    if (item.status === 'clear' && item.universalKey) {
      clearKeys.add(item.universalKey);
    }
  }

  const safeBrief = (raw?.brief && typeof raw.brief === 'object'
    ? raw.brief
    : {}) as Partial<BriefFields>;
  const safeString = (val: unknown) =>
    typeof val === 'string' && val.trim() ? val.trim() : TO_BE_CONFIRMED;

  const sanitizedBrief: BriefFields = {
    project: clearKeys.has('deliverable') ? safeString(safeBrief.project) : TO_BE_CONFIRMED,
    deliverables: clearKeys.has('deliverable')
      ? safeString(safeBrief.deliverables)
      : TO_BE_CONFIRMED,
    scope: clearKeys.has('scope') ? safeString(safeBrief.scope) : TO_BE_CONFIRMED,
    requirements: clearKeys.has('requirements')
      ? safeString(safeBrief.requirements)
      : TO_BE_CONFIRMED,
    deadline: clearKeys.has('deadline') ? safeString(safeBrief.deadline) : TO_BE_CONFIRMED,
    budget: clearKeys.has('budget') ? safeString(safeBrief.budget) : TO_BE_CONFIRMED,
    materialsSuppliedBy: clearKeys.has('materials')
      ? safeString(safeBrief.materialsSuppliedBy)
      : TO_BE_CONFIRMED,
    revisionsAndApproval: clearKeys.has('revisions')
      ? safeString(safeBrief.revisionsAndApproval)
      : TO_BE_CONFIRMED,
    definitionOfDone: clearKeys.has('definitionOfDone')
      ? safeString(safeBrief.definitionOfDone)
      : TO_BE_CONFIRMED,
  };

  const checklist = buildChecklistFromItems(
    verifiedItems,
    Array.isArray(raw?.checklist) ? raw.checklist : undefined,
  );

  const safeQuestions: QuestionItem[] = Array.isArray(raw?.questions)
    ? raw.questions.filter(
        (q): q is QuestionItem =>
          Boolean(q) &&
          typeof q === 'object' &&
          typeof q.question === 'string' &&
          q.question.trim().length > 0,
      )
    : [];

  return {
    ...(raw && typeof raw === 'object' ? raw : {}),
    version: typeof raw?.version === 'number' ? raw.version : 1,
    projectType: raw?.projectType ?? 'other',
    vagueWordsFound: Array.isArray(raw?.vagueWordsFound) ? raw.vagueWordsFound : [],
    contradictionsFound: Boolean(raw?.contradictionsFound),
    items: verifiedItems,
    brief: sanitizedBrief,
    checklist,
    questions: safeQuestions,
    verification: {
      verifiedCount,
      attemptedCount,
      downgradedCount,
    },
    confirmedUniversalCount: clearKeys.size,
  };
}

/**
 * Builds React-ready text segments for highlighting verified whole-phrase quotes
 * inside `sourceText` ('original' or 'reply').
 */
export function buildHighlightedSegments(
  sourceText: string,
  items: ReviewItem[],
  targetSource: 'original' | 'reply',
): TextSegment[] {
  if (typeof sourceText !== 'string' || !sourceText || !Array.isArray(items)) return [];

  const spans: HighlightSpan[] = [];

  for (const item of items) {
    if (!item || item.status === 'missing') continue;

    if (item.quote && item.quoteSource === targetSource) {
      const match = findVerifiedQuoteInText(item.quote, sourceText);
      if (match.found && countQuoteWords(match.matchedText) >= MIN_QUOTE_WORDS) {
        spans.push({
          start: match.start,
          end: match.end,
          itemId: item.id,
          status: item.status,
          quote: match.matchedText,
          point: item.point,
        });
      }
    }

    if (item.secondaryQuote && item.secondaryQuoteSource === targetSource) {
      const secMatch = findVerifiedQuoteInText(item.secondaryQuote, sourceText);
      if (secMatch.found && countQuoteWords(secMatch.matchedText) >= MIN_QUOTE_WORDS) {
        spans.push({
          start: secMatch.start,
          end: secMatch.end,
          itemId: item.id,
          status: item.status,
          quote: secMatch.matchedText,
          point: item.point,
        });
      }
    }
  }

  if (spans.length === 0) {
    return [{ text: sourceText, spans: [] }];
  }

  const boundarySet = new Set<number>([0, sourceText.length]);
  for (const span of spans) {
    boundarySet.add(span.start);
    boundarySet.add(span.end);
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

  const segments: TextSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (start >= end) continue;

    const covering = spans.filter((s) => s.start <= start && s.end >= end);
    covering.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'unclear' ? -1 : 1;
      }
      return a.end - a.start - (b.end - b.start);
    });

    segments.push({
      text: sourceText.slice(start, end),
      spans: covering,
    });
  }

  return segments;
}

export function detectCommonContradictions(text: string): string[] {
  if (typeof text !== 'string' || !text) return [];
  const lower = text.toLowerCase();
  const warnings: string[] = [];

  const hasSinglePage = /\b(single page|one page|1 page)\b/i.test(lower);
  const multiPageMatch = lower.match(/\b([2-9]|[1-9]\d+)\s+pages?\b/i);
  if (hasSinglePage && multiPageMatch) {
    warnings.push(`Page count contradiction: single page vs ${multiPageMatch[0]}`);
  }

  const hasFree = /\b(no budget|free|zero budget)\b/i.test(lower);
  const hasPaid = /([$£€₹]\s?\d+|\b\d+\s?(usd|eur|gbp|inr|rs)\b)/i.test(lower);
  if (hasFree && hasPaid) {
    warnings.push('Budget contradiction detected');
  }

  return warnings;
}
