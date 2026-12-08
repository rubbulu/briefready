import type { BriefFieldKey } from '../types/brief.ts';

export type BriefValidationOutcome = 'valid' | 'needs_check' | 'gibberish';

export interface BriefFieldValidationResult {
  outcome: BriefValidationOutcome;
  normalizedValue: string;
  example: string;
  inlineMessage?: string;
  followUpQuestion?: string;
  reason?: string;
}

export const BRIEF_FIELD_PLACEHOLDERS: Record<BriefFieldKey, string> = {
  project: 'e.g. Bakery website',
  deliverables: 'e.g. 5-page marketing website',
  scope: 'e.g. Home, Menu, About, Contact pages',
  requirements: 'e.g. Domain & hosting on Vercel, mobile friendly',
  deadline: 'e.g. 15 January',
  budget: 'e.g. Rs 25,000',
  materialsSuppliedBy: 'e.g. Client will send photos by 20 October',
  revisionsAndApproval: 'e.g. 2 rounds, approved by Meera',
  definitionOfDone: 'e.g. Live on custom domain and mobile tested',
};

export const BRIEF_FIELD_EXAMPLES: Record<BriefFieldKey, string> = {
  project: 'Bakery website',
  deliverables: '5-page website with contact form',
  scope: 'Home, Menu, About, and Contact pages',
  requirements: 'Need hosting setup, mobile responsive',
  deadline: '15 January',
  budget: 'Rs 25,000',
  materialsSuppliedBy: 'Client will send photos by 20 October',
  revisionsAndApproval: '2 rounds, approved by Meera',
  definitionOfDone: 'Live on custom domain and mobile tested',
};

const KEYBOARD_MASH_REGEX =
  /(?:qwer|wert[yu]|rtyu|tyui|yuio|uiop|poiu|oiuy|iuyt|uytr|ytre|trewq|rewq|asdf|sdfg|dfgh|fghj|ghjk|hjkl|lkjh|kjhg|jhgf|hgfd|gfds|fdsa|zxcv|xcvb|cvbn|vbnm|mnbv|nbvc|bvcx|vcxz|qazx|wsxc|edcv|rfvb|tgbn|yhnm|dfgbh|fgbh|bhnm)/i;

const NO_VOWEL_KNOWN_ACRONYMS = new Set([
  'https',
  'xhtml',
  'mysql',
  'pgsql',
  'nginx',
  'flask',
  'grunt',
]);

const SHORT_VALID_TOKENS = new Set([
  'yes',
  'no',
  'haan',
  'ha',
  'han',
  'nahi',
  'na',
  'me',
  'myself',
  'i',
  'ok',
  'okay',
  'tbd',
  'n/a',
  'client',
  'both',
  'owner',
  'self',
  'none',
  'nil',
  'done',
  'live',
  'soon',
  'asap',
  'later',
  'jaldi',
]);

const KNOWN_COMMON_WORDS = new Set([
  // English common brief/project/time/role words
  'website',
  'webpage',
  'webapp',
  'mobile',
  'desktop',
  'design',
  'branding',
  'poster',
  'flyer',
  'brochure',
  'banner',
  'sticker',
  'stickers',
  'illustration',
  'translation',
  'localize',
  'subtitles',
  'transcription',
  'birthday',
  'wedding',
  'party',
  'catering',
  'guests',
  'lighting',
  'acoustic',
  'video',
  'youtube',
  'footage',
  'voiceover',
  'animation',
  'commercial',
  'portfolio',
  'ecommerce',
  'landing',
  'checkout',
  'booking',
  'contact',
  'gallery',
  'pricing',
  'services',
  'ordering',
  'delivery',
  'payment',
  'payments',
  'responsive',
  'hosting',
  'domain',
  'vercel',
  'netlify',
  'godaddy',
  'hostinger',
  'cloudflare',
  'namecheap',
  'bluehost',
  'siteground',
  'digitalocean',
  'firebase',
  'wordpress',
  'shopify',
  'squarespace',
  'heroku',
  'render',
  'github',
  'cpanel',
  'client',
  'myself',
  'agency',
  'owner',
  'founder',
  'manager',
  'director',
  'partner',
  'approver',
  'approve',
  'approves',
  'approved',
  'approval',
  'signoff',
  'revision',
  'revisions',
  'rounds',
  'unlimited',
  'confirm',
  'confirmed',
  'launch',
  'already',
  'needed',
  'photos',
  'images',
  'content',
  'assets',
  'footage',
  'guidelines',
  'materials',
  'supplied',
  'provide',
  'shared',
  'upload',
  'dropbox',
  'google',
  'gdrive',
  'whatsapp',
  'budget',
  'thousand',
  'rupees',
  'dollars',
  'flexible',
  'negotiable',
  'pending',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'august',
  'september',
  'october',
  'november',
  'december',
  'tomorrow',
  'tonight',
  'weekend',
  'morning',
  'evening',
  'diwali',
  'christmas',
  'tested',
  'complete',
  'completed',
  'finish',
  'finished',
  'export',
  'format',
  'formats',
  'concepts',
  'social',
  'instagram',
  'bakery',
  'coffee',
  'clinic',
  'studio',
  'simple',
  'modern',
  'professional',
  'minimal',
  'custom',
  'english',
  'spanish',
  'hindi',
  'marathi',
  'french',
  'german',
  'anything',
  'whatever',
  'depends',
  'somewhere',
  'around',
  // Hinglish common words
  'chahiye',
  'shaadi',
  'dukaan',
  'hazaar',
  'hajaar',
  'rupaye',
  'bhejunga',
  'bhejungi',
  'karunga',
  'karungi',
  'badhiya',
  'sundar',
  'achha',
  'mehnga',
  'behtar',
  'turant',
  'parso',
  'mahine',
  // Common names (6+ letters)
  'vikram',
  'sultana',
  'rajiya',
  'priyanka',
  'siddharth',
  'ananya',
  'rajesh',
  'deepak',
  'sharma',
  'kapoor',
  'rivera',
  'daniel',
  'rachel',
  'michael',
  'sarah',
  'aditya',
  'rohan',
  'nikhil',
  'kavita',
  'sunita',
  'manish',
  'sanjay',
  'gaurav',
  'harshita',
  'pallavi',
  'shweta',
  'krishna',
  'prashant',
  'abhishek',
  'aishwarya',
]);

const KNOWN_SUBWORDS = [
  'website',
  'design',
  'host',
  'domain',
  'approv',
  'revis',
  'round',
  'client',
  'deliver',
  'launch',
  'budget',
  'photo',
  'image',
  'video',
  'mobile',
  'market',
  'shop',
  'store',
  'school',
  'clinic',
  'bakery',
  'hotel',
  'office',
  'studio',
  'brand',
  'translat',
  'setup',
  'confirm',
  'month',
  'week',
  'tomorrow',
  'today',
  'night',
  'hazaar',
  'thousand',
  'rupee',
  'dollar',
  'vercel',
  'netlify',
  'cloud',
  'word',
];

const KNOWN_NAMES_LOWER = new Set([
  'meera',
  'alex',
  'sarah',
  'raj',
  'priya',
  'amit',
  'neha',
  'karan',
  'rohan',
  'aditi',
  'pooja',
  'rahul',
  'anjali',
  'arjun',
  'vikram',
  'sultana',
  'rajiya',
  'priyanka',
  'siddharth',
  'ananya',
  'rajesh',
  'deepak',
  'daniel',
  'rachel',
  'michael',
  'john',
  'jane',
  'david',
  'emma',
  'maya',
  'zoya',
  'isha',
  'kabir',
  'sam',
  'rita',
  'sita',
  'gita',
  'ravi',
  'nikhil',
  'kavita',
  'sunita',
  'manish',
  'sanjay',
  'gaurav',
  'shweta',
  'krishna',
]);

const MONTH_PATTERN =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';

const CONCRETE_DATE_REGEX = new RegExp(
  `(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\\s*,?\\s*)?(?:\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_PATTERN}(?:,?\\s+\\d{4})?\\b|\\b${MONTH_PATTERN}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b|\\b${MONTH_PATTERN}\\s+\\d{4}\\b|\\b\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b(?:by|before|in|on)\\s+20\\d{2}\\b)`,
  'i',
);

const CLEAR_MONTH_OR_YEAR_TIME_REGEX = new RegExp(
  `\\b(?:(?:end|start|beginning|middle|first\\s+week|last\\s+week|second\\s+week|third\\s+week)\\s+of\\s+${MONTH_PATTERN}|(?:early|mid|late|in|by|before|until|around)\\s+${MONTH_PATTERN}|${MONTH_PATTERN}(?:\\s+\\d{4})?|Q[1-4](?:\\s+20\\d{2})?|20\\d{2})\\b`,
  'i',
);

const BUDGET_NUMBER_REGEX =
  /\d|(?:\b(?:ek|one|do|two|teen|three|char|four|paanch|panch|five|six|seven|eight|nine|ten|bees|twenty|pachis|pachees|thirty|forty|fifty|pachas|sixty|seventy|eighty|ninety|hundred|sau)\s+(?:hazaar|hazar|hajaar|lakh|lakhs|crore|thousand|hundred|sau)\b)/i;

const HOSTING_OR_REQUIREMENT_VALID_REGEX =
  /\b(?:yes|no|haan|ha|han|nahi|need\s+setup|setup\s+needed|already\s+have|we\s+have|i\s+have|client\s+has|included|vercel|netlify|godaddy|hostinger|aws|cloudflare|namecheap|bluehost|siteground|digitalocean|firebase|wordpress|shopify|wix|squarespace|heroku|render|github|cpanel|domain|hosting|mobile\s+(?:friendly|responsive|tested)|dark\s+mode|cash\s+on\s+delivery|4k\s+mp4|english\s+to\s+\w+)\b/i;

const REVISION_ROLE_OR_ACTION_REGEX =
  /\b(?:i|me|myself|we|client|owner|founder|ceo|cto|manager|director|lead|head|boss|partner|team|admin|approv(?:e|es|ed|al|ing)|sign[- ]?off|unlimited)\b/i;

const VAGUE_FILLER_ONLY_REGEX =
  /^(?:soon|asap|urgent|urgently|quickly|fast|later|jaldi|jaldi\s+se|turant|baad\s+mein|next\s+week|next\s+month|this\s+week|this\s+month|tomorrow|kal|parso|agle\s+hafte|agle\s+mahine|tbd|not\s+sure|idk|maybe|perhaps|flexible|negotiable|open|low\s+budget|kam\s+budget|budget\s+kam|sasta|mehnga|kuch\s+bhi|anything|whatever|depends|something|some|a\s+few|simple|modern|clean|nice|good|ok|okay|fine|done|normal|regular)$/i;

function isExemptShortOrNumericInput(text: string): boolean {
  const lower = text.toLowerCase();
  if (SHORT_VALID_TOKENS.has(lower)) return true;

  // Pure numbers or number + unit
  if (
    /^\d[\d,.]*(?:\s*(?:k|m|lakh|lakhs|crore|thousand|hazaar|hazar|hajaar|rounds?|revisions?|pages?|screens?|concepts?|posters?|videos?|days?|weeks?|months?|people|guests))?$/i.test(
      text,
    )
  ) {
    return true;
  }

  // Currency + digits
  if (
    /^(?:[$₹€£]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[$₹€£]|rs\.?|inr|usd|eur|gbp|cad|aud)|(?:rs\.?|inr|usd|eur|gbp|cad|aud|rupaye|rupees?)\s*\d[\d,.]*)(?:\s*(?:k|m|lakh|lakhs|crore|thousand|hazaar|hazar|hajaar))?$/i.test(
      text,
    )
  ) {
    return true;
  }

  // Numeric dates like 15/11/2026 or 2026-11-15
  if (/^\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?$|^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return true;
  }

  return false;
}

export function isGibberishFieldValue(
  rawText: string,
  fieldKey?: BriefFieldKey,
): boolean {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return false;
  if (isExemptShortOrNumericInput(text)) return false;

  // Rule: more than 60% of characters are not letters/digits
  const nonSpace = text.replace(/\s+/g, '');
  if (nonSpace.length === 0) return false;
  const alnumCount = (nonSpace.match(/[\p{L}\p{N}]/gu) ?? []).length;
  if ((nonSpace.length - alnumCount) / nonSpace.length > 0.6) {
    return true;
  }

  // Rule: fewer than 2 letters (unless exempted as number/currency/date above)
  const letterCount = (text.match(/\p{L}/gu) ?? []).length;
  if (letterCount < 2) {
    return true;
  }

  // Rule: 4+ identical characters in a row (non-digits so 10000 / 25000 stays valid)
  if (/([^\d\s])\1{3,}/iu.test(text)) {
    return true;
  }

  // Rule: keyboard-mash patterns
  if (KEYBOARD_MASH_REGEX.test(text)) {
    return true;
  }

  // Rule: no vowels in a word of 5+ letters
  const rawTokens = text
    .split(/\s+/)
    .map((t) => t.replace(/^[.,!?;:'"()[\]{}]+|[.,!?;:'"()[\]{}]+$/g, ''))
    .filter(Boolean);

  for (const tok of rawTokens) {
    if (/^[a-z]{5,}$/i.test(tok)) {
      const lowerTok = tok.toLowerCase();
      if (!NO_VOWEL_KNOWN_ACRONYMS.has(lowerTok) && !/[aeiouy]/i.test(tok)) {
        return true;
      }
    }
  }

  // Rule: single token of 6+ letters that contains no known common word (English or Hinglish)
  if (rawTokens.length === 1 && /^[a-z]{6,}$/i.test(rawTokens[0])) {
    const token = rawTokens[0];
    const lowerToken = token.toLowerCase();

    const matchesKnownWord =
      KNOWN_COMMON_WORDS.has(lowerToken) ||
      KNOWN_NAMES_LOWER.has(lowerToken) ||
      KNOWN_SUBWORDS.some((sub) => lowerToken.includes(sub));

    if (!matchesKnownWord) {
      // Allow capitalized pronounceable proper names in approver/materials fields
      const isCapitalizedPronounceableName =
        (fieldKey === 'revisionsAndApproval' || fieldKey === 'materialsSuppliedBy') &&
        /^[A-Z][a-z]{5,}$/.test(token) &&
        /[aeiouy]/i.test(token) &&
        !/[bcdfghjklmnpqrstvwxz]{4,}/i.test(token);

      if (!isCapitalizedPronounceableName) {
        return true;
      }
    }
  }

  return false;
}

function buildShortQuoteSnippet(text: string): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  return cleaned.length > 32 ? `${cleaned.slice(0, 29)}...` : cleaned;
}

function getNeedsCheckFollowUp(fieldKey: BriefFieldKey, text: string): string {
  const snippet = buildShortQuoteSnippet(text);
  switch (fieldKey) {
    case 'budget':
      return `You wrote '${snippet}': what exact budget figure or range do you have in mind?`;
    case 'deadline':
      return `You wrote '${snippet}': what exact date?`;
    case 'revisionsAndApproval':
      return `You wrote '${snippet}': how many revision rounds and who approves?`;
    case 'requirements':
      return `You wrote '${snippet}': do you have hosting/domain or specific technical needs?`;
    case 'deliverables':
      return `You wrote '${snippet}': what exact deliverables and how many items?`;
    case 'scope':
      return `You wrote '${snippet}': which exact pages, features, or quantities?`;
    case 'materialsSuppliedBy':
      return `You wrote '${snippet}': which materials will you supply and by what date?`;
    case 'definitionOfDone':
      return `You wrote '${snippet}': what exact checks mark the work as complete?`;
    default:
      return `You wrote '${snippet}': could you add the specific project details?`;
  }
}

export function validateBriefFieldValue(
  fieldKeyInput: BriefFieldKey | 'hosting',
  rawText: string,
): BriefFieldValidationResult {
  const fieldKey: BriefFieldKey =
    fieldKeyInput === 'hosting' ? 'requirements' : fieldKeyInput;
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  const example = BRIEF_FIELD_EXAMPLES[fieldKey];

  if (!text) {
    return {
      outcome: 'valid',
      normalizedValue: '',
      example,
    };
  }

  if (isGibberishFieldValue(text, fieldKey)) {
    return {
      outcome: 'gibberish',
      normalizedValue: text,
      example,
      inlineMessage: `That doesn't look like a clear answer. Try something like: ${example}.`,
      reason: 'Input failed gibberish validation.',
    };
  }

  const lower = text.toLowerCase();
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/^[.,!?;:]+|[.,!?;:]+$/g, ''))
    .filter(Boolean);

  if (fieldKey === 'budget') {
    if (BUDGET_NUMBER_REGEX.test(text)) {
      return { outcome: 'valid', normalizedValue: text, example };
    }
    return {
      outcome: 'needs_check',
      normalizedValue: text,
      example,
      followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
      reason: 'Budget needs a number (digits or hazaar/lakh/thousand).',
    };
  }

  if (fieldKey === 'deadline') {
    if (CONCRETE_DATE_REGEX.test(text) || CLEAR_MONTH_OR_YEAR_TIME_REGEX.test(text)) {
      return { outcome: 'valid', normalizedValue: text, example };
    }
    return {
      outcome: 'needs_check',
      normalizedValue: text,
      example,
      followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
      reason: 'Deadline needs a date or a clear calendar time phrase.',
    };
  }

  if (fieldKey === 'revisionsAndApproval') {
    const hasRevisionNumber =
      /\d/.test(text) ||
      /\b(?:one|two|three|four|five|ek|do|zero|no)\s+(?:rounds?|revisions?)\b/i.test(text);
    const hasRoleOrAction = REVISION_ROLE_OR_ACTION_REGEX.test(text);
    const hasName = words.some(
      (w) =>
        KNOWN_NAMES_LOWER.has(w.toLowerCase()) ||
        (/^[A-Z][a-z]{2,}$/.test(w) && !VAGUE_FILLER_ONLY_REGEX.test(w)),
    );

    if (
      (hasRevisionNumber || hasRoleOrAction || hasName) &&
      !VAGUE_FILLER_ONLY_REGEX.test(lower)
    ) {
      return { outcome: 'valid', normalizedValue: text, example };
    }
    return {
      outcome: 'needs_check',
      normalizedValue: text,
      example,
      followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
      reason: 'Revisions & approver needs a number or a name/role.',
    };
  }

  if (fieldKey === 'requirements') {
    if (HOSTING_OR_REQUIREMENT_VALID_REGEX.test(text)) {
      return { outcome: 'valid', normalizedValue: text, example };
    }
    if (!VAGUE_FILLER_ONLY_REGEX.test(lower) && words.length >= 2) {
      return { outcome: 'valid', normalizedValue: text, example };
    }
    return {
      outcome: 'needs_check',
      normalizedValue: text,
      example,
      followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
      reason: 'Hosting & domain / requirements needs yes/no/haan/nahi, a provider, or clear details.',
    };
  }

  // Other fields: need at least 3 words or a meaningful short answer (not vague filler)
  if (VAGUE_FILLER_ONLY_REGEX.test(lower)) {
    return {
      outcome: 'needs_check',
      normalizedValue: text,
      example,
      followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
      reason: 'Answer is too vague and needs confirmation.',
    };
  }

  if (
    (fieldKey === 'deliverables' || fieldKey === 'scope') &&
    /^(?:website|logo|app|video|event|party|poster|translation)$/i.test(lower)
  ) {
    return {
      outcome: 'needs_check',
      normalizedValue: text,
      example,
      followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
      reason: 'Project type only — needs exact deliverables or pages/items.',
    };
  }

  if (words.length >= 3) {
    return { outcome: 'valid', normalizedValue: text, example };
  }

  // Meaningful short answers (1-2 words) per field
  if (
    fieldKey === 'materialsSuppliedBy' &&
    /\b(?:client|me|myself|we|agency|ready|shared|none)\b/i.test(lower)
  ) {
    return { outcome: 'valid', normalizedValue: text, example };
  }

  if (
    (fieldKey === 'project' ||
      fieldKey === 'deliverables' ||
      fieldKey === 'scope' ||
      fieldKey === 'definitionOfDone') &&
    words.length === 2
  ) {
    return { outcome: 'valid', normalizedValue: text, example };
  }

  return {
    outcome: 'needs_check',
    normalizedValue: text,
    example,
    followUpQuestion: getNeedsCheckFollowUp(fieldKey, text),
    reason: 'Needs at least 3 words or a clearer short answer.',
  };
}
