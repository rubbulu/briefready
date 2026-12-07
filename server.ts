import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AnalysisResult,
  BriefFieldKey,
  BriefState,
  ProjectType,
  ReviewStatus,
  UniversalFieldKey,
} from './src/types/brief.ts';
import {
  buildSafeQuestionsForState,
  DEFAULT_FIELD_QUESTIONS,
  sanitizeBriefFieldKey,
  UNIVERSAL_BRIEF_FIELDS,
  BRIEF_FIELD_TO_UNIVERSAL_KEY,
} from './src/utils/briefState.ts';
import {
  detectCommonContradictions,
  verifyAnalysisResult,
} from './src/utils/quoteVerifier.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_INPUT_CHARS = 3000;
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

let primaryQuotaBlockedUntil = 0;
const responseCache = new Map<string, unknown>();

function getCachedResponse<T>(key: string): T | null {
  return (responseCache.get(key) as T | undefined) ?? null;
}

function setCachedResponse(key: string, value: unknown) {
  if (responseCache.size >= 50) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, value);
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota')
  );
}

function parseRetryDelayMs(err: unknown): number {
  const raw = err instanceof Error ? err.message : String(err || '');
  const match = raw.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (match) {
    const sec = Number(match[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(sec * 1000, 60 * 60 * 1000);
    }
  }
  return 10 * 60 * 1000;
}

function formatReadableApiError(rawMessage: string): string {
  try {
    const jsonStart = rawMessage.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { message?: string; status?: string };
      };
      const innerMsg = parsed?.error?.message;
      if (typeof innerMsg === 'string' && innerMsg.trim()) {
        const firstLine = innerMsg.split('\n')[0].trim();
        const retryMatch = innerMsg.match(/Please retry in ([^\s.]+(?:\s[^\s.]+)*)/i);
        return retryMatch ? `${firstLine} Retry in ${retryMatch[1]}.` : firstLine;
      }
    }
  } catch {
    // Fall back to rawMessage below
  }
  return rawMessage;
}

function tryParseModelJson(raw: string): Record<string, unknown> | null {
  let cleaned = (raw || '').trim();
  if (!cleaned) return null;
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function buildSafeAnalysisFallback(
  requestText: string,
  replyText: string,
  previousVersion: number,
): AnalysisResult {
  const safeItems = UNIVERSAL_BRIEF_FIELDS.map((fieldKey, idx) => {
    const def = DEFAULT_FIELD_QUESTIONS[fieldKey];
    const uKey = BRIEF_FIELD_TO_UNIVERSAL_KEY[fieldKey];
    return {
      id: `safe-item-${idx + 1}`,
      point: def.resolvesField,
      universalKey: uKey,
      status: 'missing' as const,
      quote: '',
      why: 'Could not verify this detail automatically, so it stays marked open without guessing.',
      question: def.question,
      questionPriority: def.priority,
      actionLabel: `Confirm ${def.resolvesField.toLowerCase()}`,
    };
  });

  const safeQuestions = UNIVERSAL_BRIEF_FIELDS.map((fieldKey, idx) => {
    const def = DEFAULT_FIELD_QUESTIONS[fieldKey];
    return {
      id: `safe-q-${idx + 1}`,
      priority: def.priority,
      question: def.question,
      resolvesField: def.resolvesField,
      targetField: fieldKey,
      included: true,
    };
  }).sort((a, b) => a.priority - b.priority);

  const candidate: AnalysisResult = {
    version: replyText ? previousVersion + 1 : 1,
    projectType: 'other',
    languageNote:
      'The AI returned an incomplete response, so we prepared a safe starting brief with no assumptions. You can fill in details inline or click Retry scan.',
    items: safeItems,
    brief: {
      project: 'To be confirmed',
      deliverables: 'To be confirmed',
      scope: 'To be confirmed',
      requirements: 'To be confirmed',
      deadline: 'To be confirmed',
      budget: 'To be confirmed',
      materialsSuppliedBy: 'To be confirmed',
      revisionsAndApproval: 'To be confirmed',
      definitionOfDone: 'To be confirmed',
    },
    checklist: [],
    questions: safeQuestions,
    verification: { verifiedCount: 0, attemptedCount: 0, downgradedCount: 0 },
    confirmedUniversalCount: 0,
    vagueWordsFound: [],
    contradictionsFound: false,
  };

  return verifyAnalysisResult(candidate, requestText, replyText);
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const analysisResponseSchema = {
  type: Type.OBJECT,
  properties: {
    projectType: {
      type: Type.STRING,
      description:
        'Detected project category: one of web, design, event, video, translation, other.',
    },
    languageNote: {
      type: Type.STRING,
      description:
        'Optional short note if the request is non-English or gibberish/unreadable.',
    },
    items: {
      type: Type.ARRAY,
      description:
        'Whole, self-explanatory points grouped by clear (max 6), unclear (max 6), and missing (max 8). Never split sentences into fragments.',
      items: {
        type: Type.OBJECT,
        properties: {
          point: {
            type: Type.STRING,
            description:
              'A complete, self-explanatory plain-English point (e.g. "Website for a bakery", "Website style (\'modern\', \'simple and professional\')", "Budget"). Never a sentence fragment.',
          },
          universalKey: {
            type: Type.STRING,
            description:
              'One of: deliverable, scope, requirements, deadline, budget, materials, revisions, definitionOfDone, or empty string.',
          },
          status: {
            type: Type.STRING,
            description: 'Must be clear, unclear, or missing.',
          },
          quote: {
            type: Type.STRING,
            description:
              'EXACT verbatim phrase of AT LEAST 3 WORDS copied directly from the client text for clear or unclear items. Empty string for missing items.',
          },
          secondaryQuote: {
            type: Type.STRING,
            description:
              'Optional second verbatim phrase of at least 3 words (for contradictions or combined style phrases).',
          },
          why: {
            type: Type.STRING,
            description:
              'One short plain-English sentence explaining why this is clear, what is vague, or why it matters.',
          },
          question: {
            type: Type.STRING,
            description:
              'For unclear or missing items: one full, polite, ready-to-send question for the client. Empty string for clear items.',
          },
          questionPriority: {
            type: Type.INTEGER,
            description: '1 (Ask first), 2 (Ask next), or 3 (Nice to know).',
          },
          resolvesField: {
            type: Type.STRING,
            description: 'Short gap tag this question resolves (e.g. "Budget", "Online ordering").',
          },
          actionLabel: {
            type: Type.STRING,
            description:
              'Short action wording for the checklist (e.g. "Build bakery website", "Confirm online ordering").',
          },
          isContradiction: {
            type: Type.BOOLEAN,
            description: 'True only if this item flags conflicting statements.',
          },
        },
        required: ['point', 'status', 'quote', 'why'],
      },
    },
    brief: {
      type: Type.OBJECT,
      properties: {
        project: { type: Type.STRING },
        deliverables: { type: Type.STRING },
        scope: { type: Type.STRING },
        requirements: { type: Type.STRING },
        deadline: { type: Type.STRING },
        budget: { type: Type.STRING },
        materialsSuppliedBy: { type: Type.STRING },
        revisionsAndApproval: { type: Type.STRING },
        definitionOfDone: { type: Type.STRING },
      },
      required: [
        'project',
        'deliverables',
        'scope',
        'requirements',
        'deadline',
        'budget',
        'materialsSuppliedBy',
        'revisionsAndApproval',
        'definitionOfDone',
      ],
    },
    questions: {
      type: Type.ARRAY,
      description:
        'Prioritised list of full, polite, ready-to-send questions (priority 1, 2, or 3), including 1-2 project-type-aware questions.',
      items: {
        type: Type.OBJECT,
        properties: {
          priority: {
            type: Type.INTEGER,
            description: '1 (Ask first), 2 (Ask next), or 3 (Nice to know).',
          },
          question: {
            type: Type.STRING,
            description: 'Full, polite, ready-to-send sentence.',
          },
          resolvesField: {
            type: Type.STRING,
            description: 'Short tag showing which gap it resolves (e.g. "Budget").',
          },
          isProjectTypeSpecific: {
            type: Type.BOOLEAN,
            description:
              'True if tailored specifically to web, design, event, video, or translation.',
          },
        },
        required: ['priority', 'question', 'resolvesField'],
      },
    },
    whatChanged: {
      type: Type.ARRAY,
      description:
        'Only when updating with a client reply: list of points that changed status from v1 to v2.',
      items: {
        type: Type.OBJECT,
        properties: {
          field: { type: Type.STRING },
          from: { type: Type.STRING },
          to: { type: Type.STRING },
          summary: { type: Type.STRING },
        },
        required: ['field', 'from', 'to', 'summary'],
      },
    },
    vagueWordsFound: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    contradictionsFound: {
      type: Type.BOOLEAN,
    },
  },
  required: [
    'projectType',
    'items',
    'brief',
    'questions',
    'vagueWordsFound',
    'contradictionsFound',
  ],
};

const SYSTEM_INSTRUCTION = `You are BriefReady, an editorial project-scoping analyst.
Never split a sentence into fragments. Each point must be a complete, self-explanatory requirement. Never invent details the client did not write.

Rules you MUST follow strictly:
1. Respond ONLY with JSON matching the schema. Never output extra prose.
2. Work with WHOLE POINTS, never tiny word fragments:
   - Write each "point" as a complete, clear plain-English phrase or sentence (for example: "Website for a bakery", "Menu page and contact page", "Launch before 1 November", "Client will send photos").
   - Merge duplicates. Keep lists concise: max 6 Clear points, max 6 Unclear points, max 8 Missing points.
3. Quote rule (CRITICAL):
   - Every "clear" and "unclear" item MUST include a verbatim "quote" of AT LEAST 3 WORDS copied character-for-character from the client's message (or reply).
   - NEVER output a 1-word or 2-word quote like "modern", "later", or "I want to". Expand the quote to the full meaningful phrase of 3+ words containing it (for example: "a modern website for my bakery", "I will send the photos later", "I want it simple and professional").
   - For "missing" items, set "quote" to "".
4. Vague words rule:
   - Do NOT turn individual vague words (modern, simple, quickly, ASAP, professional, soon, maybe, later, nice, fun, clean, affordable, flexible) into separate standalone cards.
   - Attach them to the requirement or decision point they belong to! Example: point: "Website style ('modern', 'simple and professional')", status: "unclear", quote: "I want it simple and professional", why: "'modern', 'simple', and 'professional' can mean very different visual styles."
5. Universal fields to check across ANY project type (websites, logos, events, video, translation):
   - Deliverable (universalKey: "deliverable")
   - Scope (universalKey: "scope")
   - Requirements (universalKey: "requirements")
   - Deadline (universalKey: "deadline")
   - Budget (universalKey: "budget")
   - Materials supplied by (universalKey: "materials")
   - Revisions and approval (universalKey: "revisions")
   - Definition of done (universalKey: "definitionOfDone")
   Write "To be confirmed" in any brief field not clearly confirmed.
6. Contradiction detection:
   - If two parts of the message conflict (e.g. "5 pages" and "single page"), add an "unclear" point with isContradiction=true, quoting both full 3+ word phrases in "quote" and "secondaryQuote".
7. Questions:
   - Every "unclear" and "missing" item should map to a full, polite, ready-to-send question in "questions" (priority 1 = Ask first, 2 = Ask next, 3 = Nice to know), with a short "resolvesField" tag (e.g. "Budget", "Online ordering").
   - Include 1-2 project-type-aware questions tailored to web, design, event, video, or translation.
8. Language handling:
   - If the client request is in a non-English language, write points, reasons, brief summaries, and questions in that same language while keeping verbatim 3+ word quotes from the client text and status values strictly "clear" | "unclear" | "missing".
9. Gibberish or empty-meaning input:
   - Return 0 clear points, mark missing universal fields, set all brief fields to "To be confirmed", and explain in languageNote that the message could not be understood without guessing.`;

const questionsRecomputeResponseSchema = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      description:
        'Only the questions still needed based on the current brief state and original client message.',
      items: {
        type: Type.OBJECT,
        properties: {
          priority: {
            type: Type.INTEGER,
            description: '1 (Ask first), 2 (Ask next), or 3 (Nice to know).',
          },
          question: {
            type: Type.STRING,
            description: 'Full, polite, ready-to-send sentence.',
          },
          resolvesField: {
            type: Type.STRING,
            description:
              'Short tag showing which gap or issue this resolves (e.g. "Budget", "Online ordering").',
          },
          targetField: {
            type: Type.STRING,
            description:
              'Matching brief field key: project, deliverables, scope, requirements, deadline, budget, materialsSuppliedBy, revisionsAndApproval, definitionOfDone, or empty string.',
          },
          isProjectTypeSpecific: {
            type: Type.BOOLEAN,
            description:
              'True if tailored specifically to web, design, event, video, or translation.',
          },
          needsCheck: {
            type: Type.BOOLEAN,
            description:
              'True ONLY if a current/user-entered brief value raises a conflict, unrealistic budget for the stated scope, or contradictory date/requirement that needs a targeted follow-up check.',
          },
          checkReason: {
            type: Type.STRING,
            description:
              'One short line explaining the issue when needsCheck is true (empty string otherwise).',
          },
        },
        required: ['priority', 'question', 'resolvesField'],
      },
    },
  },
  required: ['questions'],
};

const RECOMPUTE_QUESTIONS_SYSTEM_INSTRUCTION = `You are BriefReady, an editorial project-scoping analyst.
Your job is to recompute ONLY the client questions still needed, given the ORIGINAL CLIENT REQUEST and the CURRENT BRIEF STATE (which includes values entered or edited by the user).

Rules you MUST follow strictly:
1. Respond ONLY with JSON matching the schema. Never output extra prose.
2. Treat every field in CURRENT BRIEF STATE with status "clear" (especially source "user-entered") as an established FACT.
   - NEVER ask again about a field that is already "clear" unless its new value creates a genuine issue or conflict (see Rule 4).
   - NEVER invent facts not written in the original client request or present in CURRENT BRIEF STATE.
3. Ask ONLY about fields that are still "missing" or "unclear" (or explicit sub-details still noted as "to be confirmed" in a client-quoted field), plus unresolved ambiguities from the client message.
   - If the user cleared a previously filled field back to "missing", include a clear question for that missing field again.
4. Targeted "Needs a check" follow-up questions (CRITICAL):
   - Check whether any "clear" or "user-entered" value raises a real practical issue or contradiction against the rest of the brief or client message — for example:
     * Budget is unrealistically low for the stated scope/deliverables (e.g. "50" or "$100" for a multi-page website, online ordering, or catered event).
     * Deadline conflicts with another date or stated milestone (e.g. launch date before materials arrive, or conflicting dates).
     * Requirements, scope, or deliverables conflict with another field.
   - If such an issue exists, add a targeted follow-up question with priority=1, needsCheck=true, targetField set to the relevant brief field key, and a concise one-line "checkReason" explaining the issue.
   - If there is NO conflict or issue, set needsCheck=false and checkReason="".
5. Write each question as a full, polite, ready-to-send sentence in the same language as the client request (priority 1 = Ask first, 2 = Ask next, 3 = Nice to know).`;

function sanitizeProjectType(val: string): ProjectType {
  const lower = (val || '').toLowerCase();
  if (
    lower === 'web' ||
    lower === 'design' ||
    lower === 'event' ||
    lower === 'video' ||
    lower === 'translation'
  ) {
    return lower;
  }
  return 'other';
}

function sanitizeStatus(val: string): ReviewStatus {
  const lower = (val || '').toLowerCase();
  if (lower === 'clear' || lower === 'confirmed') return 'clear';
  if (lower === 'unclear') return 'unclear';
  return 'missing';
}

function sanitizeUniversalKey(val?: string | null): UniversalFieldKey | null {
  const valid: UniversalFieldKey[] = [
    'deliverable',
    'scope',
    'requirements',
    'deadline',
    'budget',
    'materials',
    'revisions',
    'definitionOfDone',
  ];
  if (val && valid.includes(val as UniversalFieldKey)) {
    return val as UniversalFieldKey;
  }
  return null;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err instanceof SyntaxError) {
        res.status(400).json({
          error: 'The request could not be read. Please try again.',
          code: 'BAD_REQUEST',
        });
        return;
      }
      next(err);
    },
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze', async (req, res) => {
    try {
      const requestText =
        typeof req.body?.requestText === 'string' ? req.body.requestText.trim() : '';
      const replyText =
        typeof req.body?.replyText === 'string' ? req.body.replyText.trim() : '';
      const previousVersion =
        typeof req.body?.previousVersion === 'number' ? req.body.previousVersion : 1;

      if (!requestText) {
        res.status(400).json({
          error: 'Please paste a client message first — empty or whitespace-only text cannot be scanned.',
          code: 'EMPTY_INPUT',
        });
        return;
      }

      if (requestText.length > MAX_INPUT_CHARS) {
        res.status(400).json({
          error: `Your message exceeds the ${MAX_INPUT_CHARS.toLocaleString()}-character limit. Please shorten it before scanning.`,
          code: 'INPUT_TOO_LONG',
        });
        return;
      }

      if (!/\p{L}/u.test(requestText)) {
        res.status(400).json({
          error:
            'This looks like only emojis, numbers, or symbols. Please paste a client message with written words.',
          code: 'NON_TEXT_INPUT',
        });
        return;
      }

      const rawReplyStr =
        typeof req.body?.replyText === 'string' ? req.body.replyText : '';
      if (rawReplyStr.length > 0 && !replyText) {
        res.status(400).json({
          error: 'Paste your client’s reply first — blank spaces cannot update the brief.',
          code: 'EMPTY_REPLY',
        });
        return;
      }

      if (replyText.length > MAX_INPUT_CHARS) {
        res.status(400).json({
          error: `Your reply exceeds the ${MAX_INPUT_CHARS.toLocaleString()}-character limit. Please shorten it before updating.`,
          code: 'REPLY_TOO_LONG',
        });
        return;
      }

      if (replyText && !/\p{L}/u.test(replyText)) {
        res.status(400).json({
          error:
            'Your reply looks like only emojis, numbers, or symbols. Please include written words.',
          code: 'NON_TEXT_INPUT',
        });
        return;
      }

      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'AI service is not configured yet. You can run the offline bakery demo instead.',
          code: 'MISSING_API_KEY',
        });
        return;
      }

      const mode = req.body?.mode === 'recompute_questions' ? 'recompute_questions' : 'analyze';
      const requestDeadlineMs = Date.now() + 28000;

      const callGeminiWithTimeout = async (
        model: string,
        attemptTimeoutMs: number,
        promptText: string,
        systemInstruction: string,
        schema: Record<string, unknown>,
      ) => {
        const remainingMs = requestDeadlineMs - Date.now();
        if (remainingMs <= 500) {
          throw new Error('REQUEST_TIMEOUT');
        }
        const boundedTimeoutMs = Math.min(attemptTimeoutMs, remainingMs);
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const aiPromise = ai.models.generateContent({
          model,
          contents: promptText,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: schema,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(() => reject(new Error('REQUEST_TIMEOUT')), boundedTimeoutMs);
        });
        try {
          return await Promise.race([aiPromise, timeoutPromise]);
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      };

      const callModelWithRetry = async (
        model: string,
        promptText: string,
        systemInstruction: string,
        schema: Record<string, unknown>,
      ) => {
        try {
          return await callGeminiWithTimeout(model, 14000, promptText, systemInstruction, schema);
        } catch (firstErr: unknown) {
          const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
          const isTransient =
            msg === 'request_timeout' ||
            msg.includes('503') ||
            msg.includes('unavailable') ||
            msg.includes('fetch failed') ||
            msg.includes('econnreset');
          if (!isTransient) throw firstErr;
          if (requestDeadlineMs - Date.now() < 2000) throw firstErr;
          await new Promise((r) => setTimeout(r, 350));
          return await callGeminiWithTimeout(model, 14000, promptText, systemInstruction, schema);
        }
      };

      const callWithSingleRetry = async (
        promptText: string,
        systemInstruction: string,
        schema: Record<string, unknown>,
      ) => {
        const useFallbackFirst = Date.now() < primaryQuotaBlockedUntil;
        const firstModel = useFallbackFirst ? FALLBACK_MODEL : PRIMARY_MODEL;

        try {
          return await callModelWithRetry(firstModel, promptText, systemInstruction, schema);
        } catch (err: unknown) {
          if (!useFallbackFirst && isQuotaOrRateLimitError(err)) {
            primaryQuotaBlockedUntil = Date.now() + parseRetryDelayMs(err);
            console.warn(
              `[/api/analyze] ${PRIMARY_MODEL} quota exhausted; falling back to ${FALLBACK_MODEL}.`,
            );
            return await callModelWithRetry(FALLBACK_MODEL, promptText, systemInstruction, schema);
          }
          throw err;
        }
      };

      const generateParsedJsonWithRetry = async (
        promptText: string,
        systemInstruction: string,
        schema: Record<string, unknown>,
      ): Promise<Record<string, unknown> | null> => {
        const firstResp = await callWithSingleRetry(promptText, systemInstruction, schema);
        const firstParsed = tryParseModelJson(firstResp.text ?? '');
        if (firstParsed) return firstParsed;

        console.warn('[/api/analyze] Model returned empty/invalid JSON; retrying once.');
        if (requestDeadlineMs - Date.now() < 2000) return null;

        const retryResp = await callWithSingleRetry(promptText, systemInstruction, schema);
        return tryParseModelJson(retryResp.text ?? '');
      };

      if (mode === 'recompute_questions') {
        const rawBriefState =
          req.body?.briefState && typeof req.body.briefState === 'object'
            ? (req.body.briefState as Partial<BriefState>)
            : null;
        if (!rawBriefState) {
          res.status(400).json({
            error: 'Current briefState is required to recompute questions.',
            code: 'MISSING_BRIEF_STATE',
          });
          return;
        }

        const fieldKeys: BriefFieldKey[] = [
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
        const normalizedState = {} as BriefState;
        for (const key of fieldKeys) {
          const entry = rawBriefState[key];
          normalizedState[key] = {
            value:
              typeof entry?.value === 'string' && entry.value.trim()
                ? entry.value.trim()
                : 'To be confirmed',
            status: sanitizeStatus(String(entry?.status ?? 'missing')),
            source: entry?.source === 'user-entered' ? 'user-entered' : 'client-quote',
            quote: typeof entry?.quote === 'string' ? entry.quote : undefined,
          };
        }

        const cacheKey = JSON.stringify({
          mode: 'recompute_questions',
          requestText,
          replyText,
          normalizedState,
        });
        const cached = getCachedResponse<{ questions: unknown[] }>(cacheKey);
        if (cached) {
          res.json(cached);
          return;
        }

        const recomputePrompt = `Recompute ONLY the client questions still needed based on the current brief state and original client message.

ORIGINAL CLIENT REQUEST:
"""
${requestText}
"""
${
  replyText
    ? `\nCLIENT FOLLOW-UP REPLY:\n"""\n${replyText}\n"""\n`
    : ''
}
CURRENT BRIEF STATE (treat status="clear" and source="user-entered" as confirmed facts; never ask again about clear fields unless raising a specific "needsCheck" conflict/issue):
${JSON.stringify(normalizedState, null, 2)}`;

        const parsedRecompute = await generateParsedJsonWithRetry(
          recomputePrompt,
          RECOMPUTE_QUESTIONS_SYSTEM_INSTRUCTION,
          questionsRecomputeResponseSchema,
        );

        if (!parsedRecompute) {
          console.warn(
            '[/api/analyze] recompute_questions bad JSON after retry; returning safe fallback questions.',
          );
          const safeQuestions = buildSafeQuestionsForState(normalizedState);
          res.json({ questions: safeQuestions });
          return;
        }

        const rawRecomputedQuestions = Array.isArray(parsedRecompute.questions)
          ? parsedRecompute.questions
          : [];

        const mappedQuestions = rawRecomputedQuestions
          .map((entry, idx) => {
            const obj = entry as Record<string, unknown>;
            const prioNum = Number(obj.priority);
            const priority: 1 | 2 | 3 =
              prioNum === 1 ? 1 : prioNum === 2 ? 2 : 3;
            const targetField = sanitizeBriefFieldKey(
              typeof obj.targetField === 'string' ? obj.targetField : null,
            );
            const needsCheck = Boolean(obj.needsCheck);
            const checkReason =
              needsCheck && typeof obj.checkReason === 'string' && obj.checkReason.trim()
                ? obj.checkReason.trim()
                : undefined;

            return {
              id: `q-recomputed-${idx + 1}`,
              priority: needsCheck ? (1 as const) : priority,
              question: String(obj.question ?? '').trim(),
              resolvesField: String(obj.resolvesField ?? 'General').trim() || 'General',
              targetField,
              included: true,
              isProjectTypeSpecific: Boolean(obj.isProjectTypeSpecific),
              needsCheck,
              checkReason,
            };
          })
          .filter((q) => {
            if (!q.question) return false;
            if (!q.needsCheck && q.targetField) {
              const field = normalizedState[q.targetField];
              if (
                field.status === 'clear' &&
                (field.source === 'user-entered' ||
                  !field.value.toLowerCase().includes('to be confirmed'))
              ) {
                return false;
              }
            }
            return true;
          })
          .sort((a, b) => a.priority - b.priority);

        const payload = { questions: mappedQuestions };
        setCachedResponse(cacheKey, payload);
        res.json(payload);
        return;
      }

      const analyzeCacheKey = JSON.stringify({
        mode: 'analyze',
        requestText,
        replyText,
        previousVersion,
      });
      const cachedAnalysis = getCachedResponse<AnalysisResult>(analyzeCacheKey);
      if (cachedAnalysis) {
        res.json(cachedAnalysis);
        return;
      }

      const contradictionHints = detectCommonContradictions(`${requestText}\n${replyText}`);

      const userPrompt = replyText
        ? `Analyze the original client request together with the client's follow-up reply to create Version ${previousVersion + 1} of the brief.
Move resolved items from "missing" or "unclear" to "clear" using verbatim 3+ word quotes from the Client Reply, and list every status change in "whatChanged".
Remember: Never split a sentence into fragments. Each point must be a complete, self-explanatory requirement. Never invent details the client did not write.

ORIGINAL CLIENT REQUEST:
"""
${requestText}
"""

CLIENT FOLLOW-UP REPLY:
"""
${replyText}
"""
${contradictionHints.length > 0 ? `\nPotential contradiction hints to check carefully: ${contradictionHints.join('; ')}` : ''}`
        : `Analyze this client project request into whole, self-explanatory points (clear, unclear, missing).
Remember: Never split a sentence into fragments. Each point must be a complete, self-explanatory requirement. Never invent details the client did not write.
Every "clear" and "unclear" quote MUST be a verbatim phrase of at least 3 words from the text below.

CLIENT REQUEST:
"""
${requestText}
"""
${contradictionHints.length > 0 ? `\nPotential contradiction hints to check carefully: ${contradictionHints.join('; ')}` : ''}`;

      const parsed = await generateParsedJsonWithRetry(
        userPrompt,
        SYSTEM_INSTRUCTION,
        analysisResponseSchema,
      );

      if (!parsed) {
        console.warn(
          '[/api/analyze] analyze bad JSON after retry; returning safe fallback result.',
        );
        const safeFallback = buildSafeAnalysisFallback(
          requestText,
          replyText,
          previousVersion,
        );
        res.json(safeFallback);
        return;
      }

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
      const rawChanges = Array.isArray(parsed.whatChanged) ? parsed.whatChanged : [];
      const rawBrief = (parsed.brief && typeof parsed.brief === 'object'
        ? parsed.brief
        : {}) as Record<string, unknown>;

      const mappedItems = rawItems.map((entry, idx) => {
        const obj = entry as Record<string, unknown>;
        const prioNum = Number(obj.questionPriority);
        const qPrio: 1 | 2 | 3 = prioNum === 1 ? 1 : prioNum === 2 ? 2 : 3;
        return {
          id: `item-${idx + 1}`,
          point: String(obj.point ?? 'Unspecified point'),
          universalKey: sanitizeUniversalKey(
            typeof obj.universalKey === 'string' ? obj.universalKey : null,
          ),
          status: sanitizeStatus(String(obj.status ?? 'missing')),
          quote: typeof obj.quote === 'string' ? obj.quote : '',
          secondaryQuote:
            typeof obj.secondaryQuote === 'string' && obj.secondaryQuote.trim()
              ? obj.secondaryQuote
              : undefined,
          why: String(obj.why ?? ''),
          question:
            typeof obj.question === 'string' && obj.question.trim()
              ? obj.question.trim()
              : undefined,
          questionPriority: qPrio,
          actionLabel:
            typeof obj.actionLabel === 'string' && obj.actionLabel.trim()
              ? obj.actionLabel.trim()
              : undefined,
          isContradiction: Boolean(obj.isContradiction),
        };
      });

      // Enforce concise caps (max 6 clear, 6 unclear, 8 missing)
      const clearCap = mappedItems.filter((i) => i.status === 'clear').slice(0, 6);
      const unclearCap = mappedItems.filter((i) => i.status === 'unclear').slice(0, 6);
      const missingCap = mappedItems.filter((i) => i.status === 'missing').slice(0, 8);
      const cappedItems = [...clearCap, ...unclearCap, ...missingCap];

      const candidateResult: AnalysisResult = {
        version: replyText ? previousVersion + 1 : 1,
        projectType: sanitizeProjectType(String(parsed.projectType ?? 'other')),
        languageNote:
          typeof parsed.languageNote === 'string' && parsed.languageNote.trim()
            ? parsed.languageNote.trim()
            : undefined,
        items: cappedItems,
        brief: {
          project: String(rawBrief.project ?? 'To be confirmed'),
          deliverables: String(rawBrief.deliverables ?? 'To be confirmed'),
          scope: String(rawBrief.scope ?? 'To be confirmed'),
          requirements: String(rawBrief.requirements ?? 'To be confirmed'),
          deadline: String(rawBrief.deadline ?? 'To be confirmed'),
          budget: String(rawBrief.budget ?? 'To be confirmed'),
          materialsSuppliedBy: String(rawBrief.materialsSuppliedBy ?? 'To be confirmed'),
          revisionsAndApproval: String(rawBrief.revisionsAndApproval ?? 'To be confirmed'),
          definitionOfDone: String(rawBrief.definitionOfDone ?? 'To be confirmed'),
        },
        checklist: [],
        questions: rawQuestions
          .map((entry, idx) => {
            const obj = entry as Record<string, unknown>;
            const prioNum = Number(obj.priority);
            const priority: 1 | 2 | 3 =
              prioNum === 1 ? 1 : prioNum === 2 ? 2 : 3;
            return {
              id: `q-${idx + 1}`,
              priority,
              question: String(obj.question ?? ''),
              resolvesField: String(obj.resolvesField ?? 'General'),
              included: true,
              isProjectTypeSpecific: Boolean(obj.isProjectTypeSpecific),
            };
          })
          .filter((q) => q.question.trim().length > 0)
          .sort((a, b) => a.priority - b.priority),
        whatChanged: replyText
          ? rawChanges.map((entry) => {
              const obj = entry as Record<string, unknown>;
              return {
                field: String(obj.field ?? 'Detail'),
                from: sanitizeStatus(String(obj.from ?? 'missing')),
                to: sanitizeStatus(String(obj.to ?? 'clear')),
                summary: String(obj.summary ?? ''),
              };
            })
          : undefined,
        verification: { verifiedCount: 0, attemptedCount: 0, downgradedCount: 0 },
        confirmedUniversalCount: 0,
        vagueWordsFound: Array.isArray(parsed.vagueWordsFound)
          ? parsed.vagueWordsFound.map(String)
          : [],
        contradictionsFound: Boolean(parsed.contradictionsFound),
      };

      const verifiedResult = verifyAnalysisResult(
        candidateResult,
        requestText,
        replyText,
      );

      setCachedResponse(analyzeCacheKey, verifiedResult);
      res.json(verifiedResult);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error || 'Unknown error');
      const readableMessage = formatReadableApiError(message);
      if (message === 'REQUEST_TIMEOUT') {
        console.warn('[/api/analyze] timeout:', readableMessage);
        res.status(504).json({
          error:
            'The review took too long to respond. Please retry or launch the offline Demo.',
          code: 'TIMEOUT',
        });
        return;
      }

      const lowerMsg = message.toLowerCase();
      if (
        lowerMsg.includes('429') ||
        lowerMsg.includes('resource_exhausted') ||
        lowerMsg.includes('quota')
      ) {
        console.warn('[/api/analyze] rate limit:', readableMessage);
        res.status(429).json({
          error: `Daily free-tier Gemini quota reached (${readableMessage}). You can select a billing-enabled API key in Settings > Secrets to increase your quota, retry later, or try the offline bakery example.`,
          code: 'RATE_LIMITED',
        });
        return;
      }

      console.error('[/api/analyze] error:', error);

      if (
        lowerMsg.includes('api_key') ||
        lowerMsg.includes('permission_denied') ||
        lowerMsg.includes('403')
      ) {
        res.status(403).json({
          error: `Gemini API key permission issue (${message}). Check your Settings > Secrets configuration or use the offline Demo.`,
          code: 'API_KEY_ERROR',
        });
        return;
      }

      if (lowerMsg.includes('not_found') || lowerMsg.includes('404')) {
        res.status(404).json({
          error: `Gemini model or endpoint not found (${message}).`,
          code: 'MODEL_NOT_FOUND',
        });
        return;
      }

      if (lowerMsg.includes('invalid_argument') || lowerMsg.includes('400')) {
        res.status(400).json({
          error: `Invalid request to Gemini API (${message}).`,
          code: 'BAD_REQUEST',
        });
        return;
      }

      res.status(500).json({
        error: `Review service error: ${message}`,
        code: 'SERVER_ERROR',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BriefReady server listening on http://localhost:${PORT}`);
  });
}

createApp();
