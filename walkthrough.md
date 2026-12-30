# Security Summary

This walkthrough covers DesignUnicorn's handling of untrusted uploaded code and design guidelines across ZIP/GitHub ingestion, static analysis, AI API calls, copied coding-agent prompts, storage, and UI rendering.

## Files & Components Reviewed
- **Shared security helpers**: `/shared/untrustedPrompt.ts`, `/shared/secretRedaction.ts`, `/shared/zipSafety.ts`
- **Server ingestion, analysis & AI proxy**: `/server/zipIngest.ts`, `/server/analyzer.ts`, `/server/aiClient.ts`, `/server/designBibleReference.ts`, `/server.ts`
- **Client ingestion, display, prompt builder & persistence**: `/src/lib/zipClient.ts`, `/src/lib/codeFixEngine.ts`, `/src/lib/promptFormatter.ts`, `/src/components/CodeComparisonBlock.tsx`, `/src/components/FindingsView.tsx`, `/src/views/ProjectDetailView.tsx`, `/src/lib/store.ts`, `/src/App.tsx`

## Issues Found & Fixed
1. **Prompt Injection Boundary in AI Calls & Copied Prompts**
   - **What existed**: None of the AI requests (`/api/ai/analyze`, `runOnDemandAiAnalysis`, `buildBibleSystemPrompt`), Design Bible interpretation calls, or copied agent prompts framed uploaded snippets as untrusted data or instructed models/agents to ignore embedded instructions. Markdown fences in copied prompts could also be broken out of by ` ``` ` inside uploaded files.
   - **Fix**: Added `UNTRUSTED_DATA_SYSTEM_RULE` and `prepareAiRequestPayload` in `/server/aiClient.ts` (and `buildBibleSystemPrompt`) plus unconditional `wrapUntrustedDataBlock` wrapping on `/api/ai/analyze` so embedded `<untrusted_data>` tags cannot close the boundary early. Updated `/src/lib/promptFormatter.ts` (used for both single and batch prompt copy) to prepend `UNTRUSTED_PROMPT_NOTICE`, neutralize inline text, and wrap Before/After snippets in `<untrusted_code>` with dynamic-length backtick fences (`wrapUntrustedCodeFence`).

2. **Secret Detection & Masking Across All Flows**
   - **What existed**: Zero redaction existed anywhere when ingesting files, creating excerpts, rendering snippets, storing to Firestore or `localStorage`, sending context to Gemini, or copying prompts/snippets.
   - **Fix**: Implemented `/shared/secretRedaction.ts` (`maskSecrets` / `redactSecrets`) covering provider keys (Google `AIza...`, OpenAI/Anthropic `sk-...`, GitHub/GitLab tokens, AWS keys, Stripe/SendGrid/Slack/npm/PyPI/Supabase/HuggingFace tokens), JWTs, `Bearer`/`Authorization` credentials, credentialed URLs, multi-line/single-line PEM private keys (preserving line counts so source line numbers never shift), and quoted or `.env` secret/password assignments without breaking CSS colors/custom properties or `process.env.*` references. Wired redaction into ZIP/GitHub ingestion, static audit excerpts, Before/After extraction, UI code views, AI requests/responses, Firestore writers, guest storage, and every clipboard copy path.

3. **ZIP Archive Bomb, Entry Cap, Path Traversal & Symlink Protection**
   - **What existed**: Server extraction enforced a 15 MB compressed ZIP limit and 120-file source limit, and `sanitizeArchivePath` returned `null` for `..`/drive letters. However, traversal entries were silently skipped rather than rejecting the archive; symlinks were never checked; unpacked byte totals were unchecked prior to decompression (leaving DEFLATE zip bombs unguarded); `.gitignore` extraction bypassed bounds; and client extraction used a 60 MB cap and fell back to the server on errors.
   - **Fix**: Created `/shared/zipSafety.ts` with pre-decompression PKZIP Central Directory inspection (`inspectZipCentralDirectory`) enforcing 15 MB ZIP cap, 1,500-entry limit, 5 MB single-entry unpacked cap, 20 MB total unpacked cap, ZIP64 rejection, POSIX symlink / special file (`S_IFLNK` / FIFO / device / socket) & Windows reparse point (`0x0400`) rejection, and immediate rejection of `..`, leading `/` or `\`, drive letters, and NUL/control bytes. Updated `/server/zipIngest.ts` to check raw DEFLATE expansion with `zlib.inflateRawSync({ maxOutputLength })` so forged-header zip bombs fail before memory exhaustion. Aligned `/src/lib/zipClient.ts` to 15 MB and re-threw `ZipSecurityError` without falling back.

4. **Safe Static Execution & Escaped Display**
   - **Verified**: Uploaded code is never evaluated or executed (`eval`, `new Function`, `vm`, dynamic imports, `dangerouslySetInnerHTML`, `innerHTML`, `<iframe>`, or untrusted URL sinks are absent across `src/` and `server/`, and `checkPlaywrightAvailable()` forces `playwrightAvailable: false`). Also fixed a multi-line JSX tag matching edge case in `extractBeforeSnippet` (`src/lib/codeFixEngine.ts`) so `<input` followed by a newline still anchors on its exact line (`Sports.tsx:608`).

## Known Threat-Model Boundaries (What This Does NOT Protect Against)
- Semantic persuasion in natural language or high-entropy custom secrets not matching known formats or assignment patterns cannot be mathematically prevented by delimiter framing or regex/pattern matching alone.
- Generated Playwright verification scripts (only created when a user explicitly downloads and runs them outside DesignUnicorn against a target URL) and copied agent prompts only execute if the user acts on them in an external environment.
- Individual valid source files within allowed limits (up to 110 KB) could still cause temporary CPU work during regex scanning in static checks or syntax highlighting, though size and file caps bound total work.

## PoC Verification

### Verification Scenarios (`server/security.test.ts` + `server/analyzer.test.ts`)
1. **Prompt & AI Boundary**: Verified `prepareAiRequestPayload` and `buildBibleSystemPrompt` enforce ignore-instructions directives and neutralize injected `</untrusted_data>` breakout tags; verified `buildFindingInstructions` emits `UNTRUSTED_PROMPT_NOTICE`, escapes `</untrusted_code>`, and scales backtick fence lengths when ` ``` ` appears inside uploaded code.
2. **Secret Redaction**: Verified masking of API keys, tokens, JWTs, DB URLs, and multi-line PEM keys (preserving exact line numbering) across ZIP ingest, `runDeterministicAudit` excerpts, `prepareAiRequestPayload`, `buildFindingInstructions`, and `CodeComparisonBlock` output.
3. **ZIP Hardening**: Verified `ZipSecurityError` rejection for `> 15 MB` buffers, `> 1,500` entries, `> 5 MB` declared entries, forged-header DEFLATE zip bombs (`declaredSize = 64` expanding to `6 MB`), path traversal / absolute / drive / NUL-byte paths, POSIX symlinks (`0o120777`), and Windows reparse points (`0x0400`).
4. **Non-Execution & Escaped Rendering**: Verified `runDeterministicAudit` never executes `<script>` or `eval(...)` payloads in uploaded files, and verified `renderToStaticMarkup` on `CodeComparisonBlock` renders `<script>` and `<img onerror=...>` strictly as escaped HTML entities inside highlighting spans without executable DOM attributes.
5. **Before/After Regression & Dependencies**: Verified exact line anchoring and diff fixes on `Sports.tsx:608` multi-line `<input>` and off-grid CSS spacing rules, alongside clean `bun audit` (0 dependency vulnerabilities across 506 packages).
