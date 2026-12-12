export const MAX_INGEST_CHARS = 12000;

export type IngestKind = 'txt' | 'eml' | 'whatsapp' | 'pdf' | 'audio';

export interface IngestTruncationInfo {
  truncated: boolean;
  originalLength: number;
  keptLength: number;
  cutChars: number;
}

export interface WhatsAppParsedMessage {
  sender: string;
  text: string;
  timestamp: string;
}

export interface IngestSuccessPayload {
  ok: true;
  kind: IngestKind;
  fileName: string;
  sourceChip: string;
  text: string;
  charCount: number;
  warnings: string[];
  truncation: IngestTruncationInfo;
  encoding?: string;
  removedParts?: string[];
  emailMeta?: {
    subject?: string;
    from?: string;
  };
  whatsapp?: {
    format: 'android' | 'iphone';
    senders: string[];
    messages: WhatsAppParsedMessage[];
    skippedSystemCount: number;
    skippedMediaCount: number;
  };
  pdfMeta?: {
    pageCount: number;
  };
  audioMeta?: {
    durationSec?: number;
    model?: string;
    aiNotice: string;
  };
}

export interface IngestErrorResponse {
  code: string;
  message: string;
}

export function truncateAtParagraphBoundary(
  rawText: string,
  maxChars = MAX_INGEST_CHARS,
): { text: string; truncation: IngestTruncationInfo; warning?: string } {
  const normalized = rawText.trim();
  const originalLength = normalized.length;
  if (originalLength <= maxChars) {
    return {
      text: normalized,
      truncation: {
        truncated: false,
        originalLength,
        keptLength: originalLength,
        cutChars: 0,
      },
    };
  }

  const slice = normalized.slice(0, maxChars);
  let cutIndex = slice.lastIndexOf('\n\n');
  if (cutIndex < Math.floor(maxChars * 0.35)) {
    const lineCut = slice.lastIndexOf('\n');
    if (lineCut >= Math.floor(maxChars * 0.5)) {
      cutIndex = lineCut;
    } else {
      const spaceCut = slice.lastIndexOf(' ');
      cutIndex = spaceCut >= Math.floor(maxChars * 0.6) ? spaceCut : maxChars;
    }
  }

  const kept = slice.slice(0, cutIndex).trimEnd();
  const cutChars = Math.max(0, originalLength - kept.length);
  return {
    text: kept,
    truncation: {
      truncated: true,
      originalLength,
      keptLength: kept.length,
      cutChars,
    },
    warning: `Text exceeded ${maxChars.toLocaleString()} characters and was trimmed at a paragraph boundary (${cutChars.toLocaleString()} characters cut; kept ${kept.length.toLocaleString()} of ${originalLength.toLocaleString()}).`,
  };
}

export function buildWhatsAppTextForSender(
  messages: WhatsAppParsedMessage[],
  selectedSender: string | null,
): string {
  const filtered = selectedSender
    ? messages.filter((m) => m.sender === selectedSender)
    : messages;
  return filtered.map((m) => m.text).join('\n\n').trim();
}
