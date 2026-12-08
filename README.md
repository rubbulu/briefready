# Onpoint — Clear briefs. No guessing.

Onpoint turns messy client emails and chat messages into structured, quote-verified project briefs, grouped checklists, and ready-to-send client questions—using whole, self-explanatory points rather than sentence fragments.

## Architecture Overview

### 1. Three-Part Browser Workspace (`src/App.tsx`, `src/components/*`)
A numbered step bar (`1 Understand the request`, `2 Checklist`, `3 Questions for the client`) jumps smoothly across a top-to-bottom flow:
- **Section 1 — Understand the request (`UnderstandSection.tsx`)**: Paste any request (3,000-char limit), pick a sample, or run a review. Shows highlighted whole-phrase quotes above three separated lists (**Clear**, **Unclear**, **Missing**) with bidirectional quote-to-point highlighting.
- **Section 2 — Checklist (`ChecklistSection.tsx`)**: Grouped deliverables checklist (**Must have**, **Needs confirmation**, **Still to decide**) where only Clear points appear as facts and everything else stays marked `"To be confirmed"`, paired with an editable 9-field brief summary and **Copy checklist** / **Copy brief** buttons.
- **Section 3 — Questions for the client (`QuestionsSection.tsx`)**: Grouped into **Ask first**, **Ask next**, and **Nice to know**, with include/exclude checkboxes, editable sentences, gap tags, and **Copy all questions** / **Copy as a message to the client** buttons.
- **Section 4 — Reply Update (`ReplyUpdateSection.tsx`)**: Paste the client's reply to generate Version 2, review **What changed**, and toggle between **Version 1** and **Version 2**.
- **Offline Demo & Preview (`DemoControlBar.tsx`, `PreviewModal.tsx`)**: Complete offline walkthroughs using hard-coded whole-point data.

### 2. Server-Side AI Call (`server.ts`)
- `POST /api/analyze` calls Gemini (`gemini-4-hydrogen`) via `@google/genai` with a strict JSON `responseSchema`.
- Instructs the model to work strictly in whole, self-explanatory points (no fragments), attach vague words to the points they affect, require verbatim 3+ word quotes for every `clear` and `unclear` point, and never invent missing details.

### 3. Code-Level Quote Verifier (`src/utils/quoteVerifier.ts`)
- Runs on both server and client.
- Verifies that every `clear` and `unclear` quote appears verbatim in the original text (or reply) AND contains at least 3 words.
- Any quote that fails verification or is under 3 words is automatically downgraded to `missing` with `"quote not verified"`, and unconfirmed brief fields are locked to `"To be confirmed"`.
