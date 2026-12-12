import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  IngestError,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_SECONDS,
  MAX_INGEST_CHARS,
  buildWhatsAppTextForSender,
  ingestUploadedBuffer,
} from './ingest.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES_DIR = path.resolve(__dirname, '..', 'test-fixtures');

export interface IngestFixtureCheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface IngestFixtureSuiteReport {
  ok: boolean;
  passedCount: number;
  totalCount: number;
  results: IngestFixtureCheckResult[];
}

function buildMinimalMultiPagePdfBuffer(pageCount: number): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [0];
  let cursor = 0;

  const pushStr = (s: string) => {
    const b = Buffer.from(s, 'latin1');
    parts.push(b);
    cursor += b.length;
  };
  const startObj = (num: number) => {
    offsets[num] = cursor;
    pushStr(`${num} 0 obj\n`);
  };
  const endObj = () => pushStr('\nendobj\n');

  pushStr('%PDF-1.4\n');
  const pageObjNums: number[] = [];
  const baseObj = 4;
  for (let i = 0; i < pageCount; i++) {
    pageObjNums.push(baseObj + i * 2);
  }

  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  startObj(2);
  pushStr(
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`,
  );
  endObj();

  startObj(3);
  pushStr('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  endObj();

  for (let i = 0; i < pageCount; i++) {
    const pObj = baseObj + i * 2;
    const cObj = pObj + 1;
    const streamStr = `BT\n/F1 12 Tf\n72 720 Td\n(Page ${i + 1} sample content) Tj\nET`;
    startObj(pObj);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${cObj} 0 R >>`,
    );
    endObj();

    startObj(cObj);
    pushStr(`<< /Length ${Buffer.byteLength(streamStr, 'latin1')} >>\nstream\n${streamStr}\nendstream`);
    endObj();
  }

  const xrefOffset = cursor;
  const totalObjs = offsets.length;
  pushStr(`xref\n0 ${totalObjs}\n`);
  pushStr('0000000000 65535 f \n');
  for (let n = 1; n < totalObjs; n++) {
    pushStr(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(parts);
}

async function runCheck(
  name: string,
  fn: () => Promise<string | { passed: boolean; detail: string }>,
): Promise<IngestFixtureCheckResult> {
  try {
    const out = await fn();
    if (typeof out === 'string') {
      return { name, passed: true, detail: out };
    }
    return { name, passed: out.passed, detail: out.detail };
  } catch (err: unknown) {
    return {
      name,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runIngestFixtureSuite(): Promise<IngestFixtureSuiteReport> {
  const results: IngestFixtureCheckResult[] = [];

  results.push(
    await runCheck('1. TXT UTF-8 fixture', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-client.txt'));
      const res = await ingestUploadedBuffer({ fileName: 'sample-client.txt', buffer: buf });
      const passed =
        res.kind === 'txt' &&
        res.encoding === 'utf-8' &&
        res.charCount > 20 &&
        res.sourceChip === 'From TXT: sample-client.txt';
      return {
        passed,
        detail: `kind=${res.kind}, encoding=${res.encoding}, chars=${res.charCount}, chip="${res.sourceChip}"`,
      };
    }),
  );

  results.push(
    await runCheck('2. TXT UTF-16LE encoding detection fixture', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-utf16.txt'));
      const res = await ingestUploadedBuffer({ fileName: 'sample-utf16.txt', buffer: buf });
      const passed =
        res.kind === 'txt' &&
        res.encoding === 'utf-16le' &&
        res.text.includes('4-page bakery website');
      return {
        passed,
        detail: `kind=${res.kind}, encoding=${res.encoding}, chars=${res.charCount}`,
      };
    }),
  );

  results.push(
    await runCheck('3. EML fixture strips quoted reply & keeps removedParts', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-email.eml'));
      const res = await ingestUploadedBuffer({ fileName: 'sample-email.eml', buffer: buf });
      const passed =
        res.kind === 'eml' &&
        Array.isArray(res.removedParts) &&
        res.removedParts.length >= 1 &&
        res.sourceChip === 'From EML: sample-email.eml';
      return {
        passed,
        detail: `kind=${res.kind}, mainChars=${res.charCount}, removedBlocks=${res.removedParts?.length ?? 0}`,
      };
    }),
  );

  results.push(
    await runCheck('4. WhatsApp Android fixture parses senders & skips system/media', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'whatsapp-android.txt'));
      const res = await ingestUploadedBuffer({ fileName: 'whatsapp-android.txt', buffer: buf });
      const clientOnly = res.whatsapp
        ? buildWhatsAppTextForSender(res.whatsapp.messages, 'Meera Bakery')
        : '';
      const passed =
        res.kind === 'whatsapp' &&
        res.whatsapp?.format === 'android' &&
        res.whatsapp.senders.length === 2 &&
        res.whatsapp.skippedSystemCount >= 1 &&
        res.whatsapp.skippedMediaCount >= 1 &&
        clientOnly.includes('Menu page') &&
        !clientOnly.includes('What is your deadline');
      return {
        passed,
        detail: `format=${res.whatsapp?.format}, senders=[${res.whatsapp?.senders.join(', ')}], skippedSys=${res.whatsapp?.skippedSystemCount}, skippedMedia=${res.whatsapp?.skippedMediaCount}`,
      };
    }),
  );

  results.push(
    await runCheck('5. WhatsApp iPhone fixture parses bracketed format', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'whatsapp-iphone.txt'));
      const res = await ingestUploadedBuffer({ fileName: 'whatsapp-iphone.txt', buffer: buf });
      const passed =
        res.kind === 'whatsapp' &&
        res.whatsapp?.format === 'iphone' &&
        res.whatsapp.senders.length >= 2 &&
        res.whatsapp.skippedSystemCount >= 1 &&
        res.whatsapp.skippedMediaCount >= 1;
      return {
        passed,
        detail: `format=${res.whatsapp?.format}, senders=[${res.whatsapp?.senders.join(', ')}], skippedSys=${res.whatsapp?.skippedSystemCount}, skippedMedia=${res.whatsapp?.skippedMediaCount}`,
      };
    }),
  );

  results.push(
    await runCheck('6. WhatsApp .zip fixture unpacks chat without saving to disk', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'whatsapp-export.zip'));
      const res = await ingestUploadedBuffer({ fileName: 'whatsapp-export.zip', buffer: buf });
      const passed =
        res.kind === 'whatsapp' &&
        res.sourceChip === 'From WhatsApp export' &&
        (res.whatsapp?.senders.length ?? 0) === 2;
      return {
        passed,
        detail: `kind=${res.kind}, senders=${res.whatsapp?.senders.length ?? 0}, chip="${res.sourceChip}"`,
      };
    }),
  );

  results.push(
    await runCheck('7. Text PDF fixture extracts text & pageCount', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-text.pdf'));
      const res = await ingestUploadedBuffer({ fileName: 'sample-text.pdf', buffer: buf });
      const passed =
        res.kind === 'pdf' &&
        res.pdfMeta?.pageCount === 1 &&
        res.text.toLowerCase().includes('bakery website') &&
        res.sourceChip === 'From PDF: sample-text.pdf';
      return {
        passed,
        detail: `pages=${res.pdfMeta?.pageCount}, chars=${res.charCount}, chip="${res.sourceChip}"`,
      };
    }),
  );

  results.push(
    await runCheck('8. Scanned PDF (empty text layer) returns SCANNED_PDF error', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'scanned-empty.pdf'));
      try {
        await ingestUploadedBuffer({ fileName: 'scanned-empty.pdf', buffer: buf });
        return { passed: false, detail: 'Expected SCANNED_PDF error, succeeded instead' };
      } catch (err) {
        const ok = err instanceof IngestError && err.code === 'SCANNED_PDF';
        return {
          passed: ok,
          detail: err instanceof IngestError ? `${err.code}: ${err.message}` : String(err),
        };
      }
    }),
  );

  results.push(
    await runCheck('9. Corrupt PDF returns CORRUPT_FILE error', async () => {
      const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'corrupt.pdf'));
      try {
        await ingestUploadedBuffer({ fileName: 'corrupt.pdf', buffer: buf });
        return { passed: false, detail: 'Expected CORRUPT_FILE error, succeeded instead' };
      } catch (err) {
        const ok = err instanceof IngestError && err.code === 'CORRUPT_FILE';
        return {
          passed: ok,
          detail: err instanceof IngestError ? `${err.code}: ${err.message}` : String(err),
        };
      }
    }),
  );

  results.push(
    await runCheck('10. Magic-byte mismatch (.pdf with PNG header) rejected', async () => {
      const fakePngAsPdf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      try {
        await ingestUploadedBuffer({ fileName: 'fake.pdf', buffer: fakePngAsPdf });
        return { passed: false, detail: 'Expected MAGIC_MISMATCH error, succeeded instead' };
      } catch (err) {
        const ok = err instanceof IngestError && err.code === 'MAGIC_MISMATCH';
        return {
          passed: ok,
          detail: err instanceof IngestError ? `${err.code}: ${err.message}` : String(err),
        };
      }
    }),
  );

  results.push(
    await runCheck('11. PDF over 30 pages rejected with PDF_TOO_MANY_PAGES', async () => {
      const pdf31 = buildMinimalMultiPagePdfBuffer(31);
      try {
        await ingestUploadedBuffer({ fileName: 'too-long.pdf', buffer: pdf31 });
        return { passed: false, detail: 'Expected PDF_TOO_MANY_PAGES error, succeeded instead' };
      } catch (err) {
        const ok = err instanceof IngestError && err.code === 'PDF_TOO_MANY_PAGES';
        return {
          passed: ok,
          detail: err instanceof IngestError ? `${err.code}: ${err.message}` : String(err),
        };
      }
    }),
  );

  results.push(
    await runCheck('12. Unsupported extension & empty file rejected cleanly', async () => {
      let badExtOk = false;
      let emptyOk = false;
      try {
        await ingestUploadedBuffer({ fileName: 'payload.exe', buffer: Buffer.from('MZ') });
      } catch (err) {
        badExtOk = err instanceof IngestError && err.code === 'UNSUPPORTED_FILE_TYPE';
      }
      try {
        await ingestUploadedBuffer({ fileName: 'empty.txt', buffer: Buffer.alloc(0) });
      } catch (err) {
        emptyOk = err instanceof IngestError && err.code === 'EMPTY_FILE';
      }
      return {
        passed: badExtOk && emptyOk,
        detail: `badExtRejected=${badExtOk}, emptyRejected=${emptyOk}`,
      };
    }),
  );

  results.push(
    await runCheck('13. Audio size (>4 MB) & duration (>180s) guards enforced', async () => {
      const bigMp3 = Buffer.alloc(MAX_AUDIO_BYTES + 16);
      bigMp3.write('ID3', 0, 'ascii');
      let sizeOk = false;
      let durationOk = false;

      try {
        await ingestUploadedBuffer({ fileName: 'huge.mp3', buffer: bigMp3 });
      } catch (err) {
        sizeOk = err instanceof IngestError && err.code === 'FILE_TOO_LARGE';
      }

      const smallMp3 = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x10hello', 'latin1');
      try {
        await ingestUploadedBuffer({
          fileName: 'long.mp3',
          buffer: smallMp3,
          durationSec: MAX_AUDIO_SECONDS + 5,
        });
      } catch (err) {
        durationOk = err instanceof IngestError && err.code === 'AUDIO_TOO_LONG';
      }

      return {
        passed: sizeOk && durationOk,
        detail: `oversizedAudioRejected=${sizeOk}, over3MinAudioRejected=${durationOk}`,
      };
    }),
  );

  results.push(
    await runCheck('14. 12,000-char paragraph-boundary cut & AI audio notice', async () => {
      const para = 'Client requirement paragraph with clear details for menu, pages, deadline, and budget.\n\n';
      const bigText = para.repeat(180); // > 13,500 chars
      const truncRes = await ingestUploadedBuffer({
        fileName: 'long-brief.txt',
        buffer: Buffer.from(bigText, 'utf8'),
      });

      const smallOgg = Buffer.from('OggS\x00\x02dummy-ogg-payload', 'latin1');
      const audioRes = await ingestUploadedBuffer({
        fileName: 'note.ogg',
        buffer: smallOgg,
        durationSec: 18,
        transcribeAudio: async () => ({
          transcript: 'Hi we need a bakery site by November.',
          model: 'test-mock',
        }),
      });

      const passed =
        truncRes.truncation.truncated &&
        truncRes.charCount <= MAX_INGEST_CHARS &&
        truncRes.truncation.cutChars > 0 &&
        truncRes.warnings.some((w) => w.includes('characters cut')) &&
        audioRes.kind === 'audio' &&
        audioRes.sourceChip === 'Voice note, transcribed by AI' &&
        audioRes.warnings.includes('Transcribed by AI, may contain errors');

      return {
        passed,
        detail: `kept=${truncRes.charCount}, cut=${truncRes.truncation.cutChars}, audioChip="${audioRes.sourceChip}"`,
      };
    }),
  );

  const passedCount = results.filter((r) => r.passed).length;
  return {
    ok: passedCount === results.length,
    passedCount,
    totalCount: results.length,
    results,
  };
}
