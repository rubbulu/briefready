import AdmZip from 'adm-zip';
import express from 'express';
import { simpleParser } from 'mailparser';
import multer from 'multer';
import path from 'path';

import {
  MAX_INGEST_CHARS,
  truncateAtParagraphBoundary,
  buildWhatsAppTextForSender,
  type IngestKind,
  type IngestSuccessPayload,
  type IngestTruncationInfo,
  type WhatsAppParsedMessage,
} from '../src/utils/textIngest.ts';

export {
  MAX_INGEST_CHARS,
  truncateAtParagraphBoundary,
  buildWhatsAppTextForSender,
  type IngestKind,
  type IngestSuccessPayload,
  type IngestTruncationInfo,
  type WhatsAppParsedMessage,
};

export const MAX_DOC_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB
export const MAX_AUDIO_SECONDS = 180; // 3 minutes
export const MAX_PDF_PAGES = 30;
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;

export class IngestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'IngestError';
    this.status = status;
    this.code = code;
  }
}

const DOC_EXTENSIONS = new Set(['.txt', '.eml', '.zip', '.pdf']);
const AUDIO_EXTENSIONS = new Set(['.webm', '.ogg', '.mp3', '.wav', '.m4a']);
const ALLOWED_EXTENSIONS = new Set([...DOC_EXTENSIONS, ...AUDIO_EXTENSIONS]);

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
};

function matchesPrefix(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

function matchesAscii(buf: Buffer, text: string, offset = 0): boolean {
  if (buf.length < offset + text.length) return false;
  return buf.subarray(offset, offset + text.length).toString('ascii') === text;
}

function isUtf16Buffer(buf: Buffer): 'utf-16le' | 'utf-16be' | null {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return 'utf-16le';
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return 'utf-16be';

  if (buf.length >= 6 && buf.length % 2 === 0) {
    const sampleLen = Math.min(buf.length, 256);
    let evenNuls = 0;
    let oddNuls = 0;
    const pairs = Math.floor(sampleLen / 2);
    for (let i = 0; i < pairs * 2; i += 2) {
      if (buf[i] === 0) evenNuls += 1;
      if (buf[i + 1] === 0) oddNuls += 1;
    }
    if (pairs >= 4) {
      if (oddNuls / pairs > 0.45 && evenNuls / pairs < 0.15) return 'utf-16le';
      if (evenNuls / pairs > 0.45 && oddNuls / pairs < 0.15) return 'utf-16be';
    }
  }
  return null;
}

function hasKnownBinaryMagic(buf: Buffer): boolean {
  if (matchesAscii(buf, '%PDF-')) return true;
  if (matchesPrefix(buf, [0x50, 0x4b, 0x03, 0x04])) return true; // ZIP
  if (matchesPrefix(buf, [0x50, 0x4b, 0x05, 0x06])) return true; // empty ZIP
  if (matchesPrefix(buf, [0x50, 0x4b, 0x07, 0x08])) return true; // spanned ZIP
  if (matchesPrefix(buf, [0x89, 0x50, 0x4e, 0x47])) return true; // PNG
  if (matchesPrefix(buf, [0xff, 0xd8, 0xff])) return true; // JPEG
  if (matchesAscii(buf, 'GIF8')) return true; // GIF
  if (matchesAscii(buf, 'RIFF') && matchesAscii(buf, 'WAVE', 8)) return true; // WAV
  if (matchesAscii(buf, 'OggS')) return true; // OGG
  if (matchesPrefix(buf, [0x1a, 0x45, 0xdf, 0xa3])) return true; // EBML / WebM
  if (matchesAscii(buf, 'ID3')) return true; // MP3 ID3
  if (matchesAscii(buf, 'ftyp', 4)) return true; // MP4 / M4A
  if (matchesPrefix(buf, [0x7f, 0x45, 0x4c, 0x46])) return true; // ELF
  if (matchesPrefix(buf, [0x4d, 0x5a])) return true; // PE/MZ
  return false;
}

export function validateExtensionAndMagicBytes(fileName: string, buf: Buffer): string {
  const ext = path.extname(fileName || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new IngestError(
      400,
      'UNSUPPORTED_FILE_TYPE',
      'Unsupported file type. Upload .txt, .eml, .zip (WhatsApp export), .pdf, or audio (.mp3, .wav, .ogg, .webm, .m4a).',
    );
  }

  if (buf.length === 0) {
    throw new IngestError(
      400,
      'EMPTY_FILE',
      'This file is empty. Please choose another file or paste text instead.',
    );
  }

  if (ext === '.pdf') {
    const head = buf.subarray(0, Math.min(buf.length, 32)).toString('latin1').replace(/^\s+/, '');
    if (!head.startsWith('%PDF-')) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has a .pdf extension, but its contents do not start with a valid PDF header (%PDF-).',
      );
    }
    return ext;
  }

  if (ext === '.zip') {
    const isZip =
      matchesPrefix(buf, [0x50, 0x4b, 0x03, 0x04]) ||
      matchesPrefix(buf, [0x50, 0x4b, 0x05, 0x06]) ||
      matchesPrefix(buf, [0x50, 0x4b, 0x07, 0x08]);
    if (!isZip) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has a .zip extension, but its contents are not a valid ZIP archive.',
      );
    }
    return ext;
  }

  if (ext === '.wav') {
    if (!(matchesAscii(buf, 'RIFF', 0) && matchesAscii(buf, 'WAVE', 8))) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has a .wav extension, but its magic bytes are not a valid WAV audio file.',
      );
    }
    return ext;
  }

  if (ext === '.ogg') {
    if (!matchesAscii(buf, 'OggS', 0)) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has an .ogg extension, but its magic bytes are not a valid OGG audio file.',
      );
    }
    return ext;
  }

  if (ext === '.webm') {
    if (!matchesPrefix(buf, [0x1a, 0x45, 0xdf, 0xa3])) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has a .webm extension, but its magic bytes are not a valid WebM media file.',
      );
    }
    return ext;
  }

  if (ext === '.mp3') {
    const hasId3 = matchesAscii(buf, 'ID3', 0);
    const hasMpegSync =
      buf.length >= 2 &&
      buf[0] === 0xff &&
      (buf[1] & 0xe0) === 0xe0 &&
      (buf[1] & 0x06) !== 0x00;
    if (!hasId3 && !hasMpegSync) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has an .mp3 extension, but its magic bytes do not match an MP3 audio stream.',
      );
    }
    return ext;
  }

  if (ext === '.m4a') {
    if (!matchesAscii(buf, 'ftyp', 4)) {
      throw new IngestError(
        400,
        'MAGIC_MISMATCH',
        'This file has an .m4a extension, but its magic bytes do not match an M4A/MP4 audio container.',
      );
    }
    return ext;
  }

  // .txt and .eml
  if (hasKnownBinaryMagic(buf)) {
    throw new IngestError(
      400,
      'MAGIC_MISMATCH',
      `This file has a ${ext} extension, but its contents look like a binary file rather than plain text.`,
    );
  }

  const utf16Kind = isUtf16Buffer(buf);
  if (!utf16Kind) {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0x00)) {
      throw new IngestError(
        400,
        'CORRUPT_FILE',
        `This ${ext} file contains binary NUL bytes and cannot be read as text.`,
      );
    }
  }

  return ext;
}

export function detectAndDecodeText(buf: Buffer): { text: string; encoding: string } {
  if (buf.length === 0) return { text: '', encoding: 'utf-8' };

  // Check BOMs first
  if (matchesPrefix(buf, [0xef, 0xbb, 0xbf])) {
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(3));
    return { text: decoded.replace(/\r\n?/g, '\n'), encoding: 'utf-8-bom' };
  }
  if (matchesPrefix(buf, [0xff, 0xfe])) {
    const decoded = new TextDecoder('utf-16le', { fatal: false }).decode(buf.subarray(2));
    return { text: decoded.replace(/\r\n?/g, '\n'), encoding: 'utf-16le' };
  }
  if (matchesPrefix(buf, [0xfe, 0xff])) {
    const decoded = new TextDecoder('utf-16be', { fatal: false }).decode(buf.subarray(2));
    return { text: decoded.replace(/\r\n?/g, '\n'), encoding: 'utf-16be' };
  }

  const heuristicUtf16 = isUtf16Buffer(buf);
  if (heuristicUtf16) {
    const decoded = new TextDecoder(heuristicUtf16, { fatal: false }).decode(buf);
    return { text: decoded.replace(/\r\n?/g, '\n'), encoding: heuristicUtf16 };
  }

  // Strict UTF-8 check
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return { text: decoded.replace(/\r\n?/g, '\n'), encoding: 'utf-8' };
  } catch {
    const decoded = new TextDecoder('windows-1252', { fatal: false }).decode(buf);
    return { text: decoded.replace(/\r\n?/g, '\n'), encoding: 'windows-1252' };
  }
}

function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanEmailTextAndExtractRemoved(rawBody: string): {
  mainText: string;
  removedParts: string[];
} {
  const lines = rawBody.replace(/\r\n?/g, '\n').split('\n');
  const mainLines: string[] = [];
  const removedParts: string[] = [];

  let i = 0;
  let quoteBlock: string[] = [];
  const flushQuoteBlock = () => {
    if (quoteBlock.length > 0) {
      removedParts.push(quoteBlock.join('\n').trim());
      quoteBlock = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Standard signature delimiter "-- " or "--" followed by short signature
    if (line === '-- ' || trimmed === '--') {
      flushQuoteBlock();
      const rest = lines.slice(i).join('\n').trim();
      if (rest) removedParts.push(rest);
      break;
    }

    // Mobile/client auto-signatures
    if (
      /^(Sent from my (iPhone|iPad|Android|Galaxy|Pixel|BlackBerry)|Get Outlook for (iOS|Android)|Sent via )/i.test(
        trimmed,
      )
    ) {
      flushQuoteBlock();
      const rest = lines.slice(i).join('\n').trim();
      if (rest) removedParts.push(rest);
      break;
    }

    // Reply thread delimiters ("On Mon, ... wrote:", "-----Original Message-----", Outlook From:/Sent:)
    const isReplyHeader =
      /^On .+ wrote:\s*$/i.test(trimmed) ||
      /^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}$/i.test(trimmed) ||
      (/^From:\s+.+/i.test(trimmed) &&
        i + 1 < lines.length &&
        /^(Sent|Date|To|Subject):\s+/i.test(lines[i + 1].trim()));

    if (isReplyHeader) {
      flushQuoteBlock();
      const rest = lines.slice(i).join('\n').trim();
      if (rest) removedParts.push(rest);
      break;
    }

    // Multi-line "On ... \n ... wrote:" header
    if (
      /^On\s+.{8,120}$/i.test(trimmed) &&
      i + 1 < lines.length &&
      /wrote:\s*$/i.test(lines[i + 1].trim())
    ) {
      flushQuoteBlock();
      const rest = lines.slice(i).join('\n').trim();
      if (rest) removedParts.push(rest);
      break;
    }

    if (trimmed.startsWith('>')) {
      quoteBlock.push(line);
      i += 1;
      continue;
    }

    flushQuoteBlock();
    mainLines.push(line);
    i += 1;
  }

  flushQuoteBlock();

  const mainText = mainLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const nonEmptyRemoved = removedParts.filter((part) => part.trim().length > 0);
  if (!mainText && nonEmptyRemoved.length > 0) {
    return {
      mainText: rawBody.trim(),
      removedParts: [],
    };
  }
  return { mainText, removedParts: nonEmptyRemoved };
}

const WHATSAPP_SYSTEM_PATTERNS: RegExp[] = [
  /messages and calls are end-to-end encrypted/i,
  /created group ["“]/i,
  /changed the subject/i,
  /changed this group(?:'s)? icon/i,
  /changed the group description/i,
  /added you/i,
  /you were added/i,
  /\badded\s+.+/i,
  /\bremoved\s+.+/i,
  /\bleft$/i,
  /joined using this group/i,
  /your security code with .+ changed/i,
  /this message was deleted/i,
  /you deleted this message/i,
  /missed (?:voice|video) call/i,
  /waiting for this message/i,
];

const WHATSAPP_MEDIA_LINE_RE =
  /^(?:<Media omitted>|image omitted|video omitted|audio omitted|sticker omitted|GIF omitted|document omitted|Contact card omitted|<attached:\s*[^>]+>|.*\.(?:jpg|jpeg|png|webp|gif|mp4|mov|opus|mp3|ogg|m4a|pdf|vcf)\s*\(file attached\))$/i;

function normalizeWhatsAppLine(line: string): string {
  return line.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/[\u00a0\u202f]/g, ' ');
}

function isWhatsAppSystemBody(body: string): boolean {
  const clean = body.trim();
  if (!clean) return false;
  return WHATSAPP_SYSTEM_PATTERNS.some((re) => re.test(clean));
}

function isWhatsAppMediaBody(body: string): boolean {
  const clean = normalizeWhatsAppLine(body).trim();
  if (!clean) return true;
  return WHATSAPP_MEDIA_LINE_RE.test(clean);
}

const ANDROID_WA_RE =
  /^(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4},\s*\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?)\s*-\s*(.+)$/i;
const IPHONE_WA_RE =
  /^\[(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4},\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\]\s*(.+)$/i;

export function parseWhatsAppChat(rawText: string): {
  isWhatsApp: boolean;
  format: 'android' | 'iphone';
  senders: string[];
  messages: WhatsAppParsedMessage[];
  skippedSystemCount: number;
  skippedMediaCount: number;
} {
  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  let androidHits = 0;
  let iphoneHits = 0;

  for (const rawLine of lines.slice(0, 200)) {
    const norm = normalizeWhatsAppLine(rawLine).trim();
    if (!norm) continue;
    if (IPHONE_WA_RE.test(norm)) iphoneHits += 1;
    else if (ANDROID_WA_RE.test(norm)) androidHits += 1;
  }

  const totalHits = androidHits + iphoneHits;
  if (totalHits < 1) {
    return {
      isWhatsApp: false,
      format: 'android',
      senders: [],
      messages: [],
      skippedSystemCount: 0,
      skippedMediaCount: 0,
    };
  }

  const format: 'android' | 'iphone' = iphoneHits > androidHits ? 'iphone' : 'android';
  const messages: WhatsAppParsedMessage[] = [];
  const senderSet = new Set<string>();
  let skippedSystemCount = 0;
  let skippedMediaCount = 0;
  let currentMsg: WhatsAppParsedMessage | null = null;
  let matchedTimestampLines = 0;

  const commitCurrent = () => {
    if (!currentMsg) return;
    const cleanedBody = currentMsg.text.trim();
    if (!cleanedBody) {
      currentMsg = null;
      return;
    }
    if (isWhatsAppMediaBody(cleanedBody)) {
      skippedMediaCount += 1;
      currentMsg = null;
      return;
    }
    if (!senderSet.has(currentMsg.sender)) {
      senderSet.add(currentMsg.sender);
    }
    messages.push({ ...currentMsg, text: cleanedBody });
    currentMsg = null;
  };

  for (const rawLine of lines) {
    const norm = normalizeWhatsAppLine(rawLine);
    const match = norm.trim().match(IPHONE_WA_RE) ?? norm.trim().match(ANDROID_WA_RE);
    if (match) {
      matchedTimestampLines += 1;
      commitCurrent();
      const timestamp = match[1].trim();
      const rest = match[2];
      const colonIdx = rest.indexOf(': ');
      if (colonIdx === -1) {
        // System notice without "Sender: body"
        skippedSystemCount += 1;
        continue;
      }
      const sender = rest.slice(0, colonIdx).trim();
      const body = rest.slice(colonIdx + 2).trim();
      if (!sender || isWhatsAppSystemBody(rest)) {
        skippedSystemCount += 1;
        continue;
      }
      if (isWhatsAppMediaBody(body)) {
        skippedMediaCount += 1;
        continue;
      }
      currentMsg = { sender, text: body, timestamp };
    } else if (currentMsg) {
      const trimmedCont = norm.trim();
      if (isWhatsAppMediaBody(trimmedCont)) {
        skippedMediaCount += 1;
      } else {
        currentMsg.text = `${currentMsg.text}\n${norm.trimEnd()}`;
      }
    }
  }
  commitCurrent();

  // Require at least 2 timestamped lines OR 1 parsed sender message + 1 system/timestamp line
  const looksReal =
    messages.length >= 1 && (matchedTimestampLines >= 2 || skippedSystemCount >= 1 || senderSet.size >= 1);

  return {
    isWhatsApp: looksReal && (matchedTimestampLines >= 2 || format === 'iphone'),
    format,
    senders: Array.from(senderSet),
    messages,
    skippedSystemCount,
    skippedMediaCount,
  };
}

async function extractPdfText(buf: Buffer): Promise<{ text: string; pageCount: number }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buf),
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: 0,
  });

  let doc: Awaited<typeof loadingTask.promise> | null = null;
  try {
    doc = await loadingTask.promise;
    const pageCount = doc.numPages;
    if (pageCount <= 0) {
      throw new IngestError(
        422,
        'CORRUPT_FILE',
        'This PDF contains no readable pages. Please paste the text instead.',
      );
    }
    if (pageCount > MAX_PDF_PAGES) {
      throw new IngestError(
        422,
        'PDF_TOO_MANY_PAGES',
        `This PDF has ${pageCount} pages, which exceeds the ${MAX_PDF_PAGES}-page limit. Please upload a shorter PDF or paste the text instead.`,
      );
    }

    const pageTexts: string[] = [];
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await doc.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        const lineChunks: string[] = [];
        for (const item of content.items) {
          if (item && typeof item === 'object' && 'str' in item) {
            const textItem = item as { str?: string; hasEOL?: boolean };
            const str = typeof textItem.str === 'string' ? textItem.str : '';
            if (str) lineChunks.push(str);
            if (textItem.hasEOL) lineChunks.push('\n');
            else if (str && !str.endsWith(' ')) lineChunks.push(' ');
          }
        }
        const cleanedPage = lineChunks
          .join('')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        if (cleanedPage) {
          pageTexts.push(cleanedPage);
        }
      } finally {
        page.cleanup();
      }
    }

    const joined = pageTexts.join('\n\n').trim();
    if (!joined || !/\p{L}|\p{N}/u.test(joined)) {
      throw new IngestError(
        422,
        'SCANNED_PDF',
        'This PDF looks scanned (no text layer). Please paste the text instead.',
      );
    }

    return { text: joined, pageCount };
  } catch (err: unknown) {
    if (err instanceof IngestError) throw err;
    const name = err && typeof err === 'object' ? String((err as { name?: unknown }).name ?? '') : '';
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (name === 'PasswordException' || /password|encrypted/i.test(msg)) {
      throw new IngestError(
        422,
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Please unlock it or paste the text instead.',
      );
    }
    throw new IngestError(
      422,
      'CORRUPT_FILE',
      'This PDF appears damaged or unreadable. Please check the file or paste the text instead.',
    );
  } finally {
    if (doc) {
      try {
        await doc.cleanup(false);
      } catch {
        // Ignore cleanup failure
      }
    }
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore destroy failure
    }
  }
}

export type TranscribeAudioFn = (params: {
  buffer: Buffer;
  mimeType: string;
}) => Promise<{ transcript: string; model: string }>;

export async function ingestUploadedBuffer(params: {
  fileName: string;
  buffer: Buffer;
  durationSec?: number;
  transcribeAudio?: TranscribeAudioFn;
}): Promise<IngestSuccessPayload> {
  const { fileName, buffer, durationSec, transcribeAudio } = params;
  const safeName = path.basename(fileName || 'uploaded-file');
  const ext = validateExtensionAndMagicBytes(safeName, buffer);
  const isAudio = AUDIO_EXTENSIONS.has(ext);

  if (isAudio) {
    if (buffer.byteLength > MAX_AUDIO_BYTES) {
      throw new IngestError(
        413,
        'FILE_TOO_LARGE',
        'Audio files must be 4 MB or smaller. Record a shorter voice note or paste text instead.',
      );
    }
    if (
      typeof durationSec === 'number' &&
      Number.isFinite(durationSec) &&
      durationSec > MAX_AUDIO_SECONDS
    ) {
      throw new IngestError(
        400,
        'AUDIO_TOO_LONG',
        'Voice notes are limited to 3 minutes (180 seconds). Record a shorter clip or paste text instead.',
      );
    }

    if (!transcribeAudio) {
      throw new IngestError(
        503,
        'TRANSCRIBE_UNAVAILABLE',
        'Voice-note transcription is unavailable right now. Please paste text instead.',
      );
    }

    const mimeType = AUDIO_MIME_BY_EXT[ext] ?? 'audio/webm';
    const { transcript, model } = await transcribeAudio({ buffer, mimeType });
    const cleanTranscript = transcript.trim();
    if (!cleanTranscript) {
      throw new IngestError(
        422,
        'EMPTY_AUDIO',
        'No spoken words could be transcribed from this recording. Please try again or paste text instead.',
      );
    }

    const trunc = truncateAtParagraphBoundary(cleanTranscript, MAX_INGEST_CHARS);
    const warnings = ['Transcribed by AI, may contain errors'];
    if (trunc.warning) warnings.push(trunc.warning);

    return {
      ok: true,
      kind: 'audio',
      fileName: safeName,
      sourceChip: 'Voice note, transcribed by AI',
      text: trunc.text,
      charCount: trunc.text.length,
      warnings,
      truncation: trunc.truncation,
      audioMeta: {
        durationSec,
        model,
        aiNotice: 'Transcribed by AI, may contain errors',
      },
    };
  }

  // Documents (5 MB max)
  if (buffer.byteLength > MAX_DOC_BYTES) {
    throw new IngestError(
      413,
      'FILE_TOO_LARGE',
      'Document files must be 5 MB or smaller. Upload a smaller file or paste text instead.',
    );
  }

  if (ext === '.pdf') {
    const { text, pageCount } = await extractPdfText(buffer);
    const trunc = truncateAtParagraphBoundary(text, MAX_INGEST_CHARS);
    const warnings: string[] = [];
    if (trunc.warning) warnings.push(trunc.warning);

    return {
      ok: true,
      kind: 'pdf',
      fileName: safeName,
      sourceChip: `From PDF: ${safeName}`,
      text: trunc.text,
      charCount: trunc.text.length,
      warnings,
      truncation: trunc.truncation,
      pdfMeta: { pageCount },
    };
  }

  if (ext === '.zip') {
    let zip: AdmZip;
    let entries: AdmZip.IZipEntry[];
    try {
      zip = new AdmZip(buffer);
      entries = zip.getEntries();
    } catch {
      throw new IngestError(
        422,
        'CORRUPT_FILE',
        'This .zip archive appears damaged or unreadable. Please paste the chat text instead.',
      );
    }

    if (entries.length > MAX_ZIP_ENTRIES) {
      throw new IngestError(
        422,
        'ZIP_TOO_COMPLEX',
        'This .zip file contains too many items to scan safely. Export the WhatsApp chat without media or paste the .txt file directly.',
      );
    }

    let totalDeclaredBytes = 0;
    for (const entry of entries) {
      const sz = entry.header?.size ?? 0;
      totalDeclaredBytes += sz;
      if (totalDeclaredBytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
        throw new IngestError(
          413,
          'FILE_TOO_LARGE',
          'The unzipped contents exceed safety limits. Export WhatsApp chat without media or upload the .txt file directly.',
        );
      }
    }

    const txtEntries = entries.filter(
      (e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.txt'),
    );
    if (txtEntries.length === 0) {
      throw new IngestError(
        422,
        'NO_CHAT_FILE_IN_ZIP',
        'No WhatsApp .txt chat transcript was found inside this .zip archive. Upload the .txt export or paste text instead.',
      );
    }

    const preferred =
      txtEntries.find((e) => /(?:^|\/)_?chat\.txt$/i.test(e.entryName)) ??
      txtEntries.find((e) => /whatsapp/i.test(e.entryName)) ??
      txtEntries[0];

    if ((preferred.header?.size ?? 0) > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
      throw new IngestError(
        413,
        'FILE_TOO_LARGE',
        'The chat transcript inside this .zip is too large. Please paste the relevant portion instead.',
      );
    }

    const rawEntryBuf = preferred.getData();
    if (!rawEntryBuf || rawEntryBuf.length === 0) {
      throw new IngestError(
        422,
        'EMPTY_FILE',
        'The chat transcript inside this .zip is empty. Please paste text instead.',
      );
    }

    const { text: decodedChat, encoding } = detectAndDecodeText(rawEntryBuf);
    const wa = parseWhatsAppChat(decodedChat);
    if (!wa.isWhatsApp || wa.messages.length === 0) {
      const trunc = truncateAtParagraphBoundary(decodedChat, MAX_INGEST_CHARS);
      if (!trunc.text) {
        throw new IngestError(
          422,
          'EMPTY_TEXT',
          'No readable messages were found inside this .zip archive. Please paste text instead.',
        );
      }
      const warnings = ['No WhatsApp sender timestamps detected — extracted plain text instead.'];
      if (trunc.warning) warnings.push(trunc.warning);
      return {
        ok: true,
        kind: 'txt',
        fileName: safeName,
        sourceChip: `From ZIP: ${safeName}`,
        text: trunc.text,
        charCount: trunc.text.length,
        warnings,
        truncation: trunc.truncation,
        encoding,
      };
    }

    const initialSender = wa.senders.length === 1 ? wa.senders[0] : null;
    const rawCombined = buildWhatsAppTextForSender(wa.messages, initialSender);
    const trunc = truncateAtParagraphBoundary(rawCombined, MAX_INGEST_CHARS);
    const warnings: string[] = [];
    if (wa.senders.length > 1) {
      warnings.push('Pick which sender is the client below to isolate their messages.');
    }
    if (wa.skippedSystemCount > 0 || wa.skippedMediaCount > 0) {
      warnings.push(
        `Skipped ${wa.skippedSystemCount} system line${wa.skippedSystemCount === 1 ? '' : 's'} and ${wa.skippedMediaCount} media placeholder${wa.skippedMediaCount === 1 ? '' : 's'}.`,
      );
    }
    if (trunc.warning) warnings.push(trunc.warning);

    return {
      ok: true,
      kind: 'whatsapp',
      fileName: safeName,
      sourceChip: 'From WhatsApp export',
      text: trunc.text,
      charCount: trunc.text.length,
      warnings,
      truncation: trunc.truncation,
      encoding,
      whatsapp: {
        format: wa.format,
        senders: wa.senders,
        messages: wa.messages,
        skippedSystemCount: wa.skippedSystemCount,
        skippedMediaCount: wa.skippedMediaCount,
      },
    };
  }

  if (ext === '.eml') {
    const rawHeaderPeek = buffer.subarray(0, Math.min(buffer.length, 16384)).toString('latin1');
    const looksLikeEmlHeaders = /^(From|To|Subject|Date|MIME-Version|Received|Return-Path|Content-Type):/im.test(
      rawHeaderPeek,
    );
    if (!looksLikeEmlHeaders) {
      throw new IngestError(
        422,
        'CORRUPT_FILE',
        'This .eml file is missing standard email headers. Please check the file or paste the email text instead.',
      );
    }

    let parsed: Awaited<ReturnType<typeof simpleParser>>;
    try {
      parsed = await simpleParser(buffer, { skipImageLinks: true });
    } catch {
      throw new IngestError(
        422,
        'CORRUPT_FILE',
        'This .eml email file could not be parsed. Please paste the email text instead.',
      );
    }

    const rawBody =
      typeof parsed.text === 'string' && parsed.text.trim()
        ? parsed.text
        : typeof parsed.html === 'string' && parsed.html.trim()
          ? stripHtmlToPlainText(parsed.html)
          : '';

    if (!rawBody.trim()) {
      throw new IngestError(
        422,
        'EMPTY_TEXT',
        'This email contained no readable text body. Please paste the message instead.',
      );
    }

    const { mainText, removedParts } = cleanEmailTextAndExtractRemoved(rawBody);
    const trunc = truncateAtParagraphBoundary(mainText, MAX_INGEST_CHARS);
    const warnings: string[] = [];
    if (removedParts.length > 0) {
      warnings.push(
        `Removed ${removedParts.length} quoted reply or signature block${removedParts.length === 1 ? '' : 's'} (you can inspect them below).`,
      );
    }
    if (trunc.warning) warnings.push(trunc.warning);

    return {
      ok: true,
      kind: 'eml',
      fileName: safeName,
      sourceChip: `From EML: ${safeName}`,
      text: trunc.text,
      charCount: trunc.text.length,
      warnings,
      truncation: trunc.truncation,
      removedParts,
      emailMeta: {
        subject: typeof parsed.subject === 'string' ? parsed.subject : undefined,
        from: parsed.from?.text ? parsed.from.text : undefined,
      },
    };
  }

  // .txt (plain text OR WhatsApp .txt export)
  const { text: decoded, encoding } = detectAndDecodeText(buffer);
  if (!decoded.trim()) {
    throw new IngestError(
      422,
      'EMPTY_TEXT',
      'This text file contains no readable words. Please paste your message instead.',
    );
  }

  const wa = parseWhatsAppChat(decoded);
  if (wa.isWhatsApp && wa.messages.length > 0) {
    const initialSender = wa.senders.length === 1 ? wa.senders[0] : null;
    const rawCombined = buildWhatsAppTextForSender(wa.messages, initialSender);
    const trunc = truncateAtParagraphBoundary(rawCombined, MAX_INGEST_CHARS);
    const warnings: string[] = [];
    if (wa.senders.length > 1) {
      warnings.push('Pick which sender is the client below to isolate their messages.');
    }
    if (wa.skippedSystemCount > 0 || wa.skippedMediaCount > 0) {
      warnings.push(
        `Skipped ${wa.skippedSystemCount} system line${wa.skippedSystemCount === 1 ? '' : 's'} and ${wa.skippedMediaCount} media placeholder${wa.skippedMediaCount === 1 ? '' : 's'}.`,
      );
    }
    if (trunc.warning) warnings.push(trunc.warning);

    return {
      ok: true,
      kind: 'whatsapp',
      fileName: safeName,
      sourceChip: 'From WhatsApp export',
      text: trunc.text,
      charCount: trunc.text.length,
      warnings,
      truncation: trunc.truncation,
      encoding,
      whatsapp: {
        format: wa.format,
        senders: wa.senders,
        messages: wa.messages,
        skippedSystemCount: wa.skippedSystemCount,
        skippedMediaCount: wa.skippedMediaCount,
      },
    };
  }

  const trunc = truncateAtParagraphBoundary(decoded, MAX_INGEST_CHARS);
  const warnings: string[] = [];
  if (trunc.warning) warnings.push(trunc.warning);

  return {
    ok: true,
    kind: 'txt',
    fileName: safeName,
    sourceChip: `From TXT: ${safeName}`,
    text: trunc.text,
    charCount: trunc.text.length,
    warnings,
    truncation: trunc.truncation,
    encoding,
  };
}

export function createIngestMiddleware() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_DOC_BYTES,
      files: 1,
    },
  }).single('file');
}

export function handleIngestExpressError(
  err: unknown,
  res: express.Response,
): boolean {
  if (err instanceof IngestError) {
    res.status(err.status).json({
      code: err.code,
      message: err.message,
      error: err.message,
    });
    return true;
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const msg =
        'This file exceeds the size limit (5 MB max for documents, 4 MB max for audio). Choose a smaller file or paste text instead.';
      res.status(413).json({
        code: 'FILE_TOO_LARGE',
        message: msg,
        error: msg,
      });
      return true;
    }
    const msg = err.message || 'Could not process the uploaded file.';
    res.status(400).json({
      code: 'UPLOAD_ERROR',
      message: msg,
      error: msg,
    });
    return true;
  }
  return false;
}
