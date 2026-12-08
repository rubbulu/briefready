import type { AnalysisResult, SamplePreset } from '../types/brief.ts';
import { verifyAnalysisResult } from '../utils/quoteVerifier.ts';

export const DEMO_REQUEST_TEXT =
  'Hi, I need a modern website for my bakery, quickly. It should have a menu page and a contact page, and maybe online ordering. I will send the photos later. I want it simple and professional. Launch before 1 November.';

export const PREVIEW_CLIENT_REPLY =
  'Yes to online ordering, cash on delivery only. Photos by 20 October. Budget is Rs 25,000. Two revision rounds. Modern means clean, like the sites I will send. I will approve the final site myself.';

export const SAMPLE_PRESETS: SamplePreset[] = [
  {
    id: 'sample-website',
    label: 'Website — Bakery site',
    category: 'Website',
    text: DEMO_REQUEST_TEXT,
  },
  {
    id: 'sample-logo',
    label: 'Logo — Cafe brand',
    category: 'Logo & Identity',
    text: 'Need a logo for my cafe, something fun, by next week. It should look clean on coffee cups and our Instagram profile, maybe stickers later.',
  },
  {
    id: 'sample-party',
    label: 'Birthday party — 30 guests',
    category: 'Event Planning',
    text: 'Plan a birthday party for 30 people on Saturday 14 November. Looking for dinner catering, warm lighting, and a small acoustic set. Budget is flexible depending on venue.',
  },
];

const RAW_DEMO_RESULT_V1: AnalysisResult = {
  version: 1,
  projectType: 'web',
  items: [
    {
      id: 'demo-clear-1',
      point: 'Website for a bakery',
      universalKey: 'deliverable',
      status: 'clear',
      quote: 'website for my bakery',
      why: 'The main deliverable is explicitly a website for the bakery.',
      actionLabel: 'Design and build website for the bakery',
    },
    {
      id: 'demo-clear-2',
      point: 'Menu page and contact page',
      universalKey: 'scope',
      status: 'clear',
      quote: 'a menu page and a contact page',
      why: 'Two specific pages are clearly requested.',
      actionLabel: 'Create menu page and contact page',
    },
    {
      id: 'demo-clear-3',
      point: 'Launch before 1 November',
      universalKey: 'deadline',
      status: 'clear',
      quote: 'Launch before 1 November',
      why: 'A target launch deadline is explicitly stated.',
      actionLabel: 'Prepare site for launch before 1 November',
    },
    {
      id: 'demo-clear-4',
      point: 'Client will send photos',
      universalKey: 'materials',
      status: 'clear',
      quote: 'I will send the photos',
      why: 'The client confirmed they are providing the bakery photos.',
      actionLabel: 'Receive bakery photos from client',
    },
    {
      id: 'demo-unclear-1',
      point: "Website style ('modern', 'simple and professional')",
      universalKey: null,
      status: 'unclear',
      quote: 'I want it simple and professional',
      secondaryQuote: 'a modern website for my bakery',
      why: "'modern', 'simple', and 'professional' can mean very different visual styles.",
      actionLabel: 'Align on visual style with example sites',
    },
    {
      id: 'demo-unclear-2',
      point: "Online ordering ('maybe')",
      universalKey: null,
      status: 'unclear',
      quote: 'and maybe online ordering',
      why: "'maybe' leaves store scope, checkout, and payment method undecided.",
      actionLabel: 'Decide if online ordering is in scope',
    },
    {
      id: 'demo-unclear-3',
      point: "Speed ('quickly')",
      universalKey: null,
      status: 'unclear',
      quote: 'for my bakery, quickly',
      why: "'quickly' signals urgency without naming milestone or review dates.",
      actionLabel: 'Set milestone dates before 1 November',
    },
    {
      id: 'demo-unclear-4',
      point: "Photo timing ('later')",
      universalKey: null,
      status: 'unclear',
      quote: 'send the photos later',
      why: "'later' gives no arrival date before the 1 November launch.",
      actionLabel: 'Confirm photo delivery deadline',
    },
    {
      id: 'demo-missing-1',
      point: 'Budget',
      universalKey: 'budget',
      status: 'missing',
      quote: '',
      why: 'No budget figure or price range was mentioned.',
      actionLabel: 'Confirm project budget',
    },
    {
      id: 'demo-missing-2',
      point: 'Revisions and approver',
      universalKey: 'revisions',
      status: 'missing',
      quote: '',
      why: 'Not clear how many edit rounds are included or who gives final approval.',
      actionLabel: 'Agree revision rounds and final approver',
    },
    {
      id: 'demo-missing-3',
      point: 'Who writes menu text and prices',
      universalKey: null,
      status: 'missing',
      quote: '',
      why: 'Not stated whether the client supplies written menu copy and pricing.',
      actionLabel: 'Confirm who writes menu text and prices',
    },
    {
      id: 'demo-missing-4',
      point: 'Hosting and domain',
      universalKey: 'requirements',
      status: 'missing',
      quote: '',
      why: 'Not stated who owns or sets up the domain name and web hosting.',
      actionLabel: 'Confirm hosting and domain setup',
    },
    {
      id: 'demo-missing-5',
      point: 'Definition of done',
      universalKey: 'definitionOfDone',
      status: 'missing',
      quote: '',
      why: 'No final launch checklist or sign-off standard was specified.',
      actionLabel: 'Agree final launch sign-off checklist',
    },
  ],
  brief: {
    project: 'Bakery website',
    deliverables: 'Website for a bakery (menu page and contact page)',
    scope: 'Menu page and contact page (online ordering to be confirmed)',
    requirements: 'To be confirmed',
    deadline: 'Launch before 1 November',
    budget: 'To be confirmed',
    materialsSuppliedBy: 'Client will send photos (timing and menu text/prices to be confirmed)',
    revisionsAndApproval: 'To be confirmed',
    definitionOfDone: 'To be confirmed',
  },
  checklist: [],
  questions: [
    {
      id: 'demo-q-1',
      priority: 1,
      question: 'Is online ordering required for launch, and if so, how should payments work?',
      resolvesField: 'Online ordering',
      included: true,
      isProjectTypeSpecific: true,
    },
    {
      id: 'demo-q-2',
      priority: 1,
      question: 'What is your budget range for this project?',
      resolvesField: 'Budget',
      included: true,
    },
    {
      id: 'demo-q-3',
      priority: 1,
      question: 'What exact date counts as "before 1 November", and who will approve the final site?',
      resolvesField: 'Deadline & Approval',
      included: true,
    },
    {
      id: 'demo-q-4',
      priority: 2,
      question: 'By what date will the bakery photos arrive, and who will write the menu text and prices?',
      resolvesField: 'Photos & Menu copy',
      included: true,
    },
    {
      id: 'demo-q-5',
      priority: 2,
      question: 'What do "modern" and "simple" look like to you—could you share 2 or 3 websites you like?',
      resolvesField: 'Website style',
      included: true,
    },
    {
      id: 'demo-q-6',
      priority: 2,
      question: 'Do you already have a domain name and web hosting, or should we include setup?',
      resolvesField: 'Hosting & domain',
      included: true,
      isProjectTypeSpecific: true,
    },
    {
      id: 'demo-q-7',
      priority: 3,
      question: 'How many revision rounds would you like included before final launch?',
      resolvesField: 'Revisions',
      included: true,
    },
  ],
  verification: { verifiedCount: 8, attemptedCount: 8, downgradedCount: 0 },
  confirmedUniversalCount: 4,
  vagueWordsFound: ['modern', 'quickly', 'maybe', 'later', 'simple', 'professional'],
  contradictionsFound: false,
  nonAssumptions: [
    'Did NOT assume online ordering is included or guess a payment gateway.',
    'Did NOT invent a budget or hourly estimate.',
    'Did NOT assume who writes the menu text and item prices.',
    'Did NOT assume hosting or domain ownership.',
    'Did NOT invent revision limits or pick a random launch day.',
  ],
};

export const DEMO_RESULT_V1: AnalysisResult = verifyAnalysisResult(
  RAW_DEMO_RESULT_V1,
  DEMO_REQUEST_TEXT,
);

const RAW_PREVIEW_RESULT_V2: AnalysisResult = {
  version: 2,
  projectType: 'web',
  items: [
    {
      id: 'prev-clear-1',
      point: 'Website for a bakery',
      universalKey: 'deliverable',
      status: 'clear',
      quote: 'website for my bakery',
      why: 'Main website deliverable confirmed in the initial request.',
      actionLabel: 'Design and build website for the bakery',
    },
    {
      id: 'prev-clear-2',
      point: 'Menu page, contact page, and online ordering (cash on delivery)',
      universalKey: 'scope',
      status: 'clear',
      quote: 'Yes to online ordering, cash on delivery only',
      secondaryQuote: 'a menu page and a contact page',
      why: 'Meera confirmed online ordering with cash on delivery only.',
      actionLabel: 'Build menu page, contact page, and cash-on-delivery ordering',
    },
    {
      id: 'prev-clear-3',
      point: 'Clean visual style matching reference sites',
      universalKey: 'requirements',
      status: 'clear',
      quote: 'Modern means clean, like the sites I will send',
      why: 'Visual direction clarified as clean; example links promised.',
      actionLabel: 'Apply clean design matching Meera’s reference sites',
    },
    {
      id: 'prev-clear-4',
      point: 'Launch before 1 November',
      universalKey: 'deadline',
      status: 'clear',
      quote: 'Launch before 1 November',
      why: 'Target launch window remains before 1 November.',
      actionLabel: 'Launch website before 1 November',
    },
    {
      id: 'prev-clear-5',
      point: 'Budget is Rs 25,000',
      universalKey: 'budget',
      status: 'clear',
      quote: 'Budget is Rs 25,000',
      why: 'Total budget explicitly stated in Meera’s reply.',
      actionLabel: 'Deliver within Rs 25,000 budget',
    },
    {
      id: 'prev-clear-6',
      point: 'Photos delivered by 20 October',
      universalKey: 'materials',
      status: 'clear',
      quote: 'Photos by 20 October',
      why: 'Exact handoff deadline for bakery photography confirmed.',
      actionLabel: 'Collect bakery photos by 20 October',
    },
    {
      id: 'prev-clear-7',
      point: 'Two revision rounds; Meera approves final site',
      universalKey: 'revisions',
      status: 'clear',
      quote: 'I will approve the final site myself',
      secondaryQuote: 'Two revision rounds',
      why: 'Revision limit and final sign-off owner are both clear.',
      actionLabel: 'Complete up to 2 revision rounds for Meera’s sign-off',
    },
    {
      id: 'prev-unclear-1',
      point: 'Reference site links still pending',
      universalKey: null,
      status: 'unclear',
      quote: 'like the sites I will send',
      why: 'Style is clearer ("clean"), waiting on the specific example links.',
      actionLabel: 'Receive reference website links from Meera',
    },
    {
      id: 'prev-missing-1',
      point: 'Hosting and domain',
      universalKey: null,
      status: 'missing',
      quote: '',
      why: 'Still not stated who owns or manages domain and web hosting.',
      actionLabel: 'Confirm domain and hosting setup',
    },
    {
      id: 'prev-missing-2',
      point: 'Definition of done & menu copy',
      universalKey: 'definitionOfDone',
      status: 'missing',
      quote: '',
      why: 'Final launch sign-off criteria and menu text authorship remain open.',
      actionLabel: 'Confirm menu copy authorship and launch sign-off',
    },
  ],
  brief: {
    project: 'Bakery website with online ordering',
    deliverables: 'Bakery website with menu page, contact page, and cash-on-delivery online ordering',
    scope: 'Menu page, contact page, and cash-on-delivery online ordering',
    requirements: 'Clean aesthetic matching reference sites (hosting & domain to be confirmed)',
    deadline: 'Launch before 1 November',
    budget: 'Rs 25,000',
    materialsSuppliedBy: 'Meera supplies photos by 20 October and example sites (menu copy to be confirmed)',
    revisionsAndApproval: 'Two revision rounds; approved by Meera',
    definitionOfDone: 'To be confirmed',
  },
  checklist: [],
  questions: [
    {
      id: 'prev-q-1',
      priority: 1,
      question: 'Do you already own a domain name and web hosting, or should we set those up?',
      resolvesField: 'Hosting & domain',
      included: true,
      isProjectTypeSpecific: true,
    },
    {
      id: 'prev-q-2',
      priority: 2,
      question: 'Who will provide the written menu items and prices before 20 October?',
      resolvesField: 'Menu copy',
      included: true,
    },
    {
      id: 'prev-q-3',
      priority: 3,
      question: 'Please share the example sites you mentioned when you have a moment.',
      resolvesField: 'Reference sites',
      included: true,
    },
  ],
  whatChanged: [
    {
      field: 'Budget',
      from: 'missing',
      to: 'clear',
      summary: 'Confirmed at Rs 25,000',
    },
    {
      field: 'Online ordering',
      from: 'unclear',
      to: 'clear',
      summary: 'Confirmed with cash on delivery only',
    },
    {
      field: 'Photo timing',
      from: 'unclear',
      to: 'clear',
      summary: 'Client committed to 20 October',
    },
    {
      field: 'Revisions and approver',
      from: 'missing',
      to: 'clear',
      summary: 'Two revision rounds; Meera approves',
    },
    {
      field: 'Website style',
      from: 'unclear',
      to: 'clear',
      summary: 'Clarified as clean, matching reference sites',
    },
  ],
  verification: { verifiedCount: 8, attemptedCount: 8, downgradedCount: 0 },
  confirmedUniversalCount: 7,
  vagueWordsFound: [],
  contradictionsFound: false,
  nonAssumptions: [
    'Still did NOT invent hosting or domain ownership—kept "To be confirmed".',
    'Did NOT assume online card payments—recorded "cash on delivery only".',
    'Did NOT assume Definition of done until menu text and hosting are settled.',
  ],
};

export const PREVIEW_RESULT_V2: AnalysisResult = verifyAnalysisResult(
  RAW_PREVIEW_RESULT_V2,
  DEMO_REQUEST_TEXT,
  PREVIEW_CLIENT_REPLY,
);

export interface DemoStepInfo {
  step: number;
  caption: string;
}

export const DEMO_STEPS: DemoStepInfo[] = [
  {
    step: 1,
    caption: 'Step 1 of 6: A client sends a short, casual project request.',
  },
  {
    step: 2,
    caption: 'Step 2 of 6: Onpoint highlights full phrases from the client’s message.',
  },
  {
    step: 3,
    caption: 'Step 3 of 6: Section 1 separates Clear, Unclear, and Missing points.',
  },
  {
    step: 4,
    caption: 'Step 4 of 6: Section 2 builds a grouped Checklist and editable Brief.',
  },
  {
    step: 5,
    caption: 'Step 5 of 6: Section 3 prepares prioritised Questions for the client.',
  },
  {
    step: 6,
    caption: 'Step 6 of 6: One click copies a ready-to-send client message.',
  },
];

export interface PreviewStepInfo {
  step: number;
  actorLabel: string;
  title: string;
  description: string;
}

export const PREVIEW_STEPS: PreviewStepInfo[] = [
  {
    step: 1,
    actorLabel: 'Client writes',
    title: 'Meera sends an informal message',
    description: 'Like most real requests, key scope, budget, and timing details are vague or missing.',
  },
  {
    step: 2,
    actorLabel: 'Builder uses Onpoint',
    title: 'You paste the message into Onpoint',
    description: 'No rewriting needed—paste the raw client note straight from chat or email.',
  },
  {
    step: 3,
    actorLabel: 'Interface updates',
    title: 'Onpoint separates Clear, Unclear, and Missing (4 of 8)',
    description: 'Whole points cite Meera’s exact words. Unresolved items stay "To be confirmed".',
  },
  {
    step: 4,
    actorLabel: 'Builder writes',
    title: 'You send the prioritised questions back',
    description: 'One click formats the selected questions into a polite client message.',
  },
  {
    step: 5,
    actorLabel: 'Client replies',
    title: 'Meera answers in plain language',
    description: 'She clarifies online ordering, payment method, photo date, budget, revisions, and approver.',
  },
  {
    step: 6,
    actorLabel: 'Interface updates',
    title: 'Onpoint updates to Version 2 (7 of 8)',
    description: 'Answered points move to Clear with new verified quotes. Hosting & domain remain "To be confirmed".',
  },
  {
    step: 7,
    actorLabel: 'Agreement reached',
    title: 'Both sides now agree before work begins.',
    description: 'A transparent, quote-backed brief and grouped checklist—with zero guesswork.',
  },
];
