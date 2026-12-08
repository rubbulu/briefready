export type WorkspaceStep = 'paste' | 'review' | 'brief' | 'questions';

export type ReviewStatus = 'clear' | 'unclear' | 'missing';

export type ProjectType =
  | 'web'
  | 'design'
  | 'event'
  | 'video'
  | 'translation'
  | 'other';

export type UniversalFieldKey =
  | 'deliverable'
  | 'scope'
  | 'requirements'
  | 'deadline'
  | 'budget'
  | 'materials'
  | 'revisions'
  | 'definitionOfDone';

export interface ReviewItem {
  id: string;
  point: string;
  universalKey?: UniversalFieldKey | null;
  status: ReviewStatus;
  quote: string;
  secondaryQuote?: string;
  why: string;
  question?: string;
  questionPriority?: 1 | 2 | 3;
  actionLabel?: string;
  isContradiction?: boolean;
  quoteVerified?: boolean;
  quoteSource?: 'original' | 'reply';
  secondaryQuoteSource?: 'original' | 'reply';
  unverifiedNotice?: string;
}

export interface BriefFields {
  project: string;
  deliverables: string;
  scope: string;
  requirements: string;
  deadline: string;
  budget: string;
  materialsSuppliedBy: string;
  revisionsAndApproval: string;
  definitionOfDone: string;
}

export type BriefFieldKey = keyof BriefFields;

export type BriefFieldSource = 'client-quote' | 'user-entered';

export interface BriefFieldState {
  value: string;
  status: ReviewStatus;
  source: BriefFieldSource;
  quote?: string;
  needsCheck?: boolean;
  userUnchecked?: boolean;
  followUpQuestion?: string;
}

export type BriefState = Record<BriefFieldKey, BriefFieldState>;

export type ChecklistGroup = 'must_have' | 'needs_confirmation' | 'still_to_decide';

export interface ChecklistItem {
  id: string;
  group: ChecklistGroup;
  text: string;
  checked: boolean;
  sourceQuote?: string;
  source?: BriefFieldSource;
}

export interface QuestionItem {
  id: string;
  priority: 1 | 2 | 3;
  question: string;
  resolvesField: string;
  targetField?: BriefFieldKey | null;
  included: boolean;
  isProjectTypeSpecific?: boolean;
  needsCheck?: boolean;
  checkReason?: string;
}

export interface ChangeLogItem {
  field: string;
  from: ReviewStatus;
  to: ReviewStatus;
  summary: string;
}

export interface VerificationSummary {
  verifiedCount: number;
  attemptedCount: number;
  downgradedCount: number;
}

export interface AnalysisResult {
  version: number;
  projectType: ProjectType;
  languageNote?: string;
  items: ReviewItem[];
  brief: BriefFields;
  checklist: ChecklistItem[];
  questions: QuestionItem[];
  whatChanged?: ChangeLogItem[];
  verification: VerificationSummary;
  confirmedUniversalCount: number;
  vagueWordsFound: string[];
  contradictionsFound: boolean;
  nonAssumptions?: string[];
  answeredByModel?: string;
  mode?: 'ai' | 'basic';
}

export interface SamplePreset {
  id: string;
  label: string;
  category: string;
  text: string;
}

export interface HighlightSpan {
  start: number;
  end: number;
  itemId: string;
  status: 'clear' | 'unclear';
  quote: string;
  point: string;
}

export interface TextSegment {
  text: string;
  spans: HighlightSpan[];
}
