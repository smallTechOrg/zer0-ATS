# Agent Design: Zer0-ATS

## AI-Native Lens

Zer0-ATS is an **AI-augmented application** (pattern outcome 2): a conventional CRUD/pipeline app with three specific AI-powered capabilities that cannot be replaced by deterministic logic. Every other capability (pipeline stages, email sending, CSV import, settings, the Google OAuth connection, Drive/Sheets/Docs I/O, the two-way sheet sync and its three-way merge, feedback CRUD) is conventional and has no LLM dependency.

The three AI capabilities are:
1. **Resume Parsing** — extract a structured profile (Phase 4: extended with the tracker-sheet fields) from unstructured document text.
2. **Application Scoring** — score a candidate against a job's criteria, including semantic skills matching and role relevance; re-run with Google Form answers when they arrive.
3. **Feedback Doc Parsing** (Phase 5) — turn a free-form `<Name> - Feedback` Google Doc written by the panel into structured `InterviewFeedback` rows whenever a sync finds a new or changed doc that the ATS did not write itself.

All three are invoked server-side from route handlers or from the sync pipeline. None requires a persistent agent loop or multi-turn reasoning.

### When AI runs during a sync (Phase 5)

AI is **opt-in per sync run**: the sync's AI phase (resume parsing, scoring, and feedback-doc parsing) only runs when the request body sets `aiEnabled: true`. Omitted or `false` (the default) means the sync still pulls, pushes and matches everything else, but skips all LLM calls entirely — no default-on path exists anywhere (manual per-job sync, "sync all", and the scheduled/internal sync endpoint all default `aiEnabled` to `false` via Zod). This is a cost control: an admin turns it on for a specific run when fresh AI processing is actually wanted. As of v0.1, no UI control sets this flag — every sync-triggering button (Drive panel "Sync now", dashboard "Sync all", pipeline "Sync with Drive") always sends `{ dryRun: false }` with no `aiEnabled`, so it can currently only be set `true` via a direct API call or the `pnpm sync:drive` CLI.

The sync (`spec/data.md` → Lifecycle: Sync) is otherwise deterministic except for two well-defined steps, both skipped in dry runs **and skipped whenever `aiEnabled` is false**, both reported per application in `SyncReport.detail` / `errors[]`:

| Step | Capability | Runs for | Does **not** run for |
|---|---|---|---|
| 7 docs | **3 — Feedback doc parsing** | A matched `<Name> - Feedback` doc whose Drive `modifiedTime` is newer than `Application.feedbackDocParsedModifiedTime` **and** whose text does not contain the ATS marker line `Updated from Zer0-ATS` | Docs the ATS wrote (marker present → `skippedAtsAuthored`); unchanged docs (`skippedUnchanged`) |
| 8 ai (parse) | **1 — Resume parsing** | An application whose candidate has `rawResumeText` (uploaded, or downloaded from the sheet's Resume Link / resumes folder in step 6) and **no** `CandidateProfile`, or a profile whose tracker columns are all empty and not in `adminEditedFields` | Any row whose profile columns were filled from the sheet — the sheet is the record; AI never overrides a human-filled profile (the pulled columns are locked in `adminEditedFields`) |
| 8 ai (score) | **2 — Application scoring** | An application with a profile and no `ApplicationScore`, or whose profile was parsed/pulled in this run, or whose `FormResponse` was created/updated in this run | Everything else (steady-state syncs make zero LLM calls) |

All three rows below additionally require `aiEnabled: true` on the sync request; with the default `aiEnabled: false` none of them run regardless of the trigger conditions, and the report's AI counts stay at zero.

Scoring runs **before** the push step so the sheet's `AI Score` / `AI Score Breakdown` cells are fresh in the same run. AI failures never abort a sync — they are recorded as `errors[]` with `phase: "ai"` and the affected row is retried at the next sync (because the trigger conditions still hold).

### Opportunities re-examined for Phases 4–5

| Opportunity | Decision | Rationale |
|---|---|---|
| Sheet header → field mapping via LLM | **No AI** | Headers are known and stable (`spec/data.md` mapping table); a deterministic alias table is exact, testable and free. |
| Three-way merge / conflict resolution via LLM | **No AI** | The rule is fixed by the user ("sheet wins"); a deterministic merge is auditable, unit-testable from JSON fixtures, and never surprises the team. Conflicts are surfaced to a human instead. |
| Row ↔ application matching (emails changed, typos) via LLM | **No AI** | Identity is the normalised email by decision; fuzzy identity would silently merge different people. Email changes are logged for a human. |
| Resume file ↔ candidate matching via LLM | **No AI** | Resume Link column first, then deterministic filename-token matching with `(n)`-duplicate collapsing; unmatched files go to the report. |
| Doc title → candidate matching via LLM | **No AI** | Token-based fuzzy match on first+last name is deterministic and auditable; ambiguities are surfaced as `unmatchedDocs`. |
| Feedback doc → structured feedback | **AI (capability 3)** | Docs are free-form prose per interviewer with inconsistent headings; regex would be brittle. One-shot extraction with schema validation is the right tool. |
| Generating a submission doc body | **No AI** | Deterministic template (assignment text + form answers); no synthesis needed. |
| Generating the feedback doc body from ATS rows | **No AI** | Deterministic rendering; the marker line makes it recognisable to the sync. |
| Drafting rejection/shortlist emails per candidate | **No AI** | Org uses fixed templates; personalisation is placeholder substitution. |
| Summarising panel feedback into a recommendation | **No AI (deferred)** | Average rating + notes are sufficient at 3 interviewers; > **Assumed:** revisit if the panel grows. |
| `AI Score Breakdown` cell text | **No AI** | Fixed format `"skills 80 / exp 100 / edu 60 / rel 72"` from stored numbers. |

## Patterns Applied

### Capability 1: Resume Parsing (Phase 4 revision)

**Pattern used: Prompt Chaining (#1) + Guardrails (#18) + Exception Handling (#12) + Observability (#19)**

Rationale for Prompt Chaining over ReAct: resume parsing is a single deterministic transform — unstructured text in, structured JSON out. No tools, no branching.

#### Pipeline (implemented in `src/lib/ai/parse-resume.ts`)

```
parseResume(candidateId, opts?: { jobTitle?: string; force?: boolean })

Step 1: Load prompt
  read file: src/prompts/parse-resume.txt
  inject: {{resume_text}} = rawResumeText from DB
          {{job_title}}   = opts.jobTitle ?? title of the candidate's most recent application's job ?? "unspecified"

Step 2: LLM call (primary: OpenAI-compat; fallback: Gemini)
  model: config.OPENAI_MODEL, temperature: 0, max_tokens: 3000, response_format: json_object

Step 3: Guardrail — validate output against ParsedResumeSchema (Zod, below)
  on validation failure: throw ParseValidationError with the raw response for logging

Step 4: Write to DB (merge, not replace)
  existing = CandidateProfile(candidateId) (may be null)
  locked = opts.force ? [] : JSON.parse(existing?.adminEditedFields ?? "[]")
  for each profile field F in ParsedResume (excluding person fields):
      if F ∉ locked: write parsed value
  upsert CandidateProfile; parsedAt = now; adminEditedFields = locked (unchanged, or [] when force)
  update Candidate person fields only if empty on the Candidate row:
      phone, linkedinUrl, githubUrl, location   (never firstName/lastName/email — admin-provided identity)
```

Fields pulled from the tracker sheet by a sync are added to `adminEditedFields` exactly like admin edits, so a later re-parse (manual or sync-triggered) never overwrites what the sheet says. `force: true` (explicit admin action only) clears the lock; the AI values then count as ATS-side changes and are pushed to the sheet at the next sync — the UI warns about this.

#### `ParsedResumeSchema` (Zod, `src/lib/ai/parse-resume.ts`)

```typescript
const NotableProjectSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
  url: z.string().nullable(),
});

export const ParsedResumeSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().email().nullable(),
  phone: z.string().nullable(),
  linkedinUrl: z.string().nullable(),
  githubUrl: z.string().nullable(),
  location: z.string().nullable(),
  currentTitle: z.string().nullable(),
  currentEmployer: z.string().nullable(),
  summary: z.string().min(10),
  skills: z.array(z.string()).max(50),
  programmingLanguages: z.array(z.string()).max(30),
  frameworksTools: z.array(z.string()).max(50),
  certifications: z.array(z.string()).max(30),
  notableProjects: z.array(NotableProjectSchema).max(15),
  totalExperienceYears: z.number().min(0).max(60),
  relevantExperienceYears: z.number().min(0).max(60).nullable(),
  experienceLevel: z.enum(["FRESHER", "ENTRY_LEVEL", "MID_LEVEL", "SENIOR", "LEAD"]).nullable(),
  experienceEntries: z.array(ExperienceEntrySchema),
  educationEntries: z.array(EducationEntrySchema),
  educationLevel: z.enum(["NONE", "ASSOCIATE", "BACHELOR", "MASTER", "PHD"]),
  degree: z.string().nullable(),
  fieldOfStudy: z.string().nullable(),
  institution: z.string().nullable(),
  graduationYear: z.number().int().min(1950).max(2100).nullable(),
  cgpa: z.string().nullable(),
});
```

Profile fields eligible for the `adminEditedFields` lock: every key above except `firstName`, `lastName`, `email`, `phone`, `linkedinUrl`, `githubUrl`, `location` (those are Candidate person fields with the "only if empty" rule).

#### Error Handling (#12)

- On LLM primary failure (5xx, timeout): retry once with 2-second backoff, then fall back to Gemini adapter.
- On Gemini failure: throw `AiParseError { candidateId, provider, errorMessage }`. Route handler catches it, logs it, returns `AI_PARSE_FAILED`.
- On JSON validation failure: log raw LLM output at WARN level (first 200 chars), throw `ParseValidationError`.
- On text extraction failure (scanned PDF, corrupt file): throw `TextExtractionError` before the LLM call; candidate record is created with the file stored but `rawResumeText = null`; profile is not created; score is not computed.
- During a sync: parse errors for one application are appended to `report.errors` (phase `ai`) and the sync continues.

---

### Capability 2: Application Scoring (Phase 4 revision)

**Pattern used: Parallelization (#3) + Prompt Chaining (#1) + Guardrails (#18) + Exception Handling (#12) + Observability (#19)**

Two LLM criteria (skills match, role relevance) run in parallel; two (experience years, education level) are deterministic. Unchanged from Phase 1 except for the form-answer input and richer skills.

#### Pipeline (implemented in `src/lib/ai/score-application.ts`)

```
Input: applicationId, includeFormAnswers (boolean; callers default it to "a FormResponse exists")

Step 1: Load data
  fetch Application with: job (+ scoringCriteria), candidate (+ profile), formResponse

Step 2: Guard — profile must exist (MissingProfileError); ScoringCriteria null → default weights

Step 3: Deterministic scores (unchanged)
  experienceScore: minExperienceYears null → 100; ≥ min → 100; ≥ 0.75·min → 75; ≥ 0.5·min → 50; else 25
  educationScore:  rank ≥ required → 100; one below → 60; else 20

Step 4: Build LLM inputs
  candidate_skills = union(profile.skills, profile.programmingLanguages, profile.frameworksTools)   (Phase 4: richer skill signal)
  form_answers_section (Phase 4) = "" unless includeFormAnswers && formResponse:
      "Screening form answers (incorporate into your assessment):\n" +
      answers.map(a => `Q: ${a.question}\nA: ${a.answer || "(blank)"}`).join("\n\n")
  skillsPrompt    ← src/prompts/score-skills.txt
  relevancePrompt ← src/prompts/score-relevance.txt  (also injects candidate_summary, experience/education JSON,
                     and Phase 4: candidate_projects_json = notableProjects, relevant_experience_years)

Step 5: Parallel LLM calls (Promise.all), temperature 0, json_object

Step 6: Guardrails — SkillsScoreSchema { score 0–100, matchedRequired[], matchedPreferred[], reasoning } and
        RelevanceScoreSchema { score 0–100, reasoning }

Step 7: total = weighted sum, clamped [0, 100]

Step 8: upsert ApplicationScore with includedFormAnswers = (form_answers_section !== "")
        (the sync's push step renders this into the sheet's AI Score / AI Score Breakdown cells)
```

The Phase 1 `Q (${questionId})` formatting is replaced by real question text — the Google Form headers are meaningful ("If you had enough resources to build your own startup tomorrow. What would you build?"), so the relevance prompt sees the actual question.

#### Error Handling (#12)

- Either LLM call failure: retry once with 2-second backoff; fall back to Gemini on second failure.
- Partial failure: throw `ScoringError`; do not write a partial score — previous score intact.
- Missing profile: `MissingProfileError` → 422 `PROFILE_MISSING`.
- In the sync, scoring errors are recorded per application (`report.errors`, phase `ai`) and never abort the run; the `AI Score` cell keeps its previous value.

---

### Capability 3: Feedback Doc Parsing (Phase 5)

**Pattern used: Prompt Chaining (#1) + Guardrails (#18) + Exception Handling (#12) + Observability (#19)**

Rationale: one document in, one JSON array out; interviewer sections vary in format ("Sai:", "## Vivek", "Feedback from Gunjan —", tables pasted from a form). A single extraction call with a strict schema and a "skip if unparseable" policy is sufficient; no tools, no iteration.

Invocation: from the sync's docs step (`src/lib/google/sync/pull.ts` → `pullDocs`) for every matched feedback doc that is new/changed and not ATS-authored; never from a route directly. The same doc is parsed at most once per `modifiedTime`.

#### Pipeline (implemented in `src/lib/ai/parse-feedback-doc.ts`)

```
parseFeedbackDoc(docText: string, ctx: { candidateName: string; jobTitle: string }): Promise<ParsedFeedbackDoc | null>

Step 0: Pre-checks (no LLM)
  text = docText.trim(); if text.length < 20 → return null (empty doc)
  if isAtsAuthoredFeedbackDoc(text) → return null   (defensive; the caller already skips these)
  if text.length > 30_000 → truncate to 30_000 chars (log WARN)

Step 1: Load prompt src/prompts/parse-feedback-doc.txt
  inject {{candidate_name}}, {{job_title}}, {{doc_text}}

Step 2: LLM call — temperature 0, max_tokens 2500, json_object

Step 3: Guardrail — ParsedFeedbackDocSchema (below)
  invalid JSON / schema failure → log WARN with first 200 chars → return null  (sync records "unparseable" in errors[] and keeps feedbackDocId; feedbackDocParsedModifiedTime is still advanced so the same text is not retried until the doc changes)

Step 4: Post-validation normalisation (deterministic)
  drop feedbacks whose notes are blank AND rating is null
  rating null but notes present → drop (rating is mandatory in the org process; note in report.errors "no rating for <interviewer>")
  interviewerName: trim, collapse whitespace, Title Case first letter; empty → "Interviewer N"
  criteriaScores: clamp 0–10, round to integer; drop keys with null
  dedupe by interviewerName (case-insensitive): keep the LAST occurrence

Step 5: Return { feedbacks, hiringDecision, decisionNotes }
  Caller upserts InterviewFeedback rows with source DRIVE_IMPORT (ATS-sourced rows for the same interviewer are NOT overwritten) and applies hiringDecision only if Application.hiringDecision == PENDING.
```

#### `ParsedFeedbackDocSchema` (Zod)

```typescript
const CriteriaScoresSchema = z.object({
  communication: z.number().min(0).max(10).nullable().optional(),
  leadership: z.number().min(0).max(10).nullable().optional(),
  problemDesign: z.number().min(0).max(10).nullable().optional(),
  problemSolving: z.number().min(0).max(10).nullable().optional(),
  programming: z.number().min(0).max(10).nullable().optional(),
  systemDesign: z.number().min(0).max(10).nullable().optional(),
  gtmStrategy: z.number().min(0).max(10).nullable().optional(),
  analyticsData: z.number().min(0).max(10).nullable().optional(),
});

export const ParsedFeedbackDocSchema = z.object({
  feedbacks: z.array(z.object({
    interviewerName: z.string(),
    rating: z.number().int().min(1).max(4).nullable(),
    criteriaScores: CriteriaScoresSchema.default({}),
    notes: z.string(),
  })).max(10),
  hiringDecision: z.enum(["HIRE", "REJECT", "HOLD"]).nullable(),
  decisionNotes: z.string().nullable(),
});
```

#### Error Handling (#12)

- LLM failure after retry + Gemini fallback → `AiFeedbackParseError` → the sync logs it, adds `{ fileId, message }` to `report.errors` (phase `docs`), leaves `feedbackDocParsedModifiedTime` unchanged (so it is retried next sync), and continues.
- Unit tests use recorded doc exports in `tests/fixtures/docs/` (`feedback-doc-three-interviewers.txt`, `feedback-doc-single-with-decision.txt`, `feedback-doc-empty.txt`, `feedback-doc-ats-authored.txt`) with the LLM mocked; the sync round-trip integration test calls the real LLM on the sandbox folder's feedback doc and asserts `feedbacks.length === 3`, every `rating ∈ 1..4`, the interviewer name set equals `{"Sai","Vivek","Gunjan"}`, and that the ATS-authored doc is reported as `skippedAtsAuthored = 1`.

---

## Patterns Considered and Rejected

| Pattern | Considered for | Decision |
|---|---|---|
| ReAct Loop (#17 + #5) | Resume parsing / feedback parsing | Rejected — fixed transforms, no tools needed, no branching. |
| ReAct Loop (#17 + #5) | Scoring | Rejected — criteria are independent; parallelization is cheaper and faster. |
| Tool Use (#5) with Drive/Sheets tools | Sync | Rejected — the sync is a fixed, idempotent procedure over known tabs/folders with a user-mandated merge rule; giving an LLM Drive tools adds cost and non-determinism to a batch job that must be auditable. |
| Reflection (#4) | Parsing + Scoring + Feedback parsing | Rejected — extra round-trip per operation; schema guardrails + retries suffice. |
| Multi-Agent (#7) | Overall system | Rejected — three independent single-shot pipelines. |
| Memory Management (#8) | Candidate history | Rejected — the DB (and the sheet) is the memory; every call is self-contained. |
| Knowledge Retrieval / RAG (#14) | Skill matching / JD context | Rejected — criteria, JD description and candidate data fit in context. |
| Planning (#6) | Any capability | Rejected — fixed known procedures. |
| Learning and Adaptation (#9) | Score calibration from hiring decisions | Rejected for now — `hiringDecision` + `InterviewFeedback` capture a signal; > **Assumed:** a future phase could compare AI `total` with panel `averageRating`; out of scope here. |
| LLM-Generated Code Execution (#22) | Sheet parsing / merge | Rejected — deterministic mapping table and merge engine. |
| MCP (#10) | Google tools | Rejected — direct `googleapis` calls from conventional code. |

## LLM Abstraction Layer (`src/lib/ai/client.ts`)

Unchanged from Phase 1:

```typescript
interface LlmClient {
  chat(prompt: string, options: { temperature?: number; maxTokens?: number; responseFormat?: "text" | "json_object" }):
    Promise<{ content: string; usage: { promptTokens: number; completionTokens: number } }>;
}
```

Adapters `OpenAiCompatAdapter` (primary when `OPENAI_API_KEY` set) and `GeminiAdapter`; retry once on 429/5xx with 2 s backoff; typed `LlmError`. `renderPrompt(template, vars)` replaces `{{var}}` (missing → empty string).

## Prompt Files

Loaded at runtime via `fs.readFileSync` from `src/prompts/`.

### `src/prompts/parse-resume.txt` (Phase 4)

```
You are a resume parser for a hiring team. Extract structured information from the resume text below and return ONLY a valid JSON object — no prose, no markdown, no code fences.

The candidate is being considered for the role: {{job_title}}

Return exactly this structure:
{
  "firstName": "string",
  "lastName": "string",
  "email": "string or null",
  "phone": "string or null",
  "linkedinUrl": "string or null",
  "githubUrl": "string or null — GitHub, GitLab or personal portfolio URL",
  "location": "string or null — city, country",
  "currentTitle": "string or null — most recent job title",
  "currentEmployer": "string or null — most recent employer",
  "summary": "string — write a compelling 3–5 sentence professional summary of this candidate",
  "skills": ["concrete technical skills, tools and competencies"],
  "programmingLanguages": ["programming languages only, e.g. Python, TypeScript"],
  "frameworksTools": ["frameworks, libraries, platforms and tools, e.g. PyTorch, LangChain, Docker"],
  "certifications": ["named certifications, e.g. AWS Solutions Architect"],
  "notableProjects": [
    { "name": "string", "description": "one sentence or null", "url": "string or null" }
  ],
  "totalExperienceYears": number,
  "relevantExperienceYears": number or null — years of experience directly relevant to the role "{{job_title}}"; null if the role is unspecified,
  "experienceLevel": "FRESHER | ENTRY_LEVEL | MID_LEVEL | SENIOR | LEAD or null",
  "experienceEntries": [
    { "company": "string", "title": "string", "startDate": "YYYY-MM or YYYY", "endDate": "YYYY-MM or YYYY or null if current", "description": "string or null" }
  ],
  "educationEntries": [
    { "institution": "string", "degree": "string or null", "field": "string or null", "graduationYear": number or null }
  ],
  "educationLevel": "NONE | ASSOCIATE | BACHELOR | MASTER | PHD",
  "degree": "string or null — the highest degree as written, e.g. B.Tech, M.Sc",
  "fieldOfStudy": "string or null — field of the highest degree",
  "institution": "string or null — institution of the highest degree",
  "graduationYear": number or null — year of the highest degree,
  "cgpa": "string or null — CGPA or percentage of the highest degree as written, e.g. '8.4 CGPA' or '82%'"
}

Rules:
- skills: concrete technologies, tools, languages, frameworks, certifications — NOT soft skills
- programmingLanguages and frameworksTools must be subsets of skills (also list them in skills)
- totalExperienceYears: sum non-overlapping work experience durations (exclude internships shorter than 3 months); round to one decimal; 0 for a fresher
- experienceLevel: FRESHER = no professional experience; ENTRY_LEVEL < 2 years; MID_LEVEL 2–5; SENIOR 5–10; LEAD > 10 or a lead/principal/manager title
- educationLevel: highest degree attained; degree/fieldOfStudy/institution/graduationYear/cgpa describe that same highest degree
- summary: YOU write this — 3 to 5 sentences synthesizing this person's career and value
- Return null for fields that cannot be determined — never an empty string; return [] for lists with no data
- Do NOT include any text outside the JSON object

Resume text:
{{resume_text}}
```

### `src/prompts/score-skills.txt`

```
You are evaluating a candidate's skills for a specific role.

Required skills: {{required_skills}}
Preferred skills: {{preferred_skills}}
Candidate skills: {{candidate_skills}}
{{form_answers_section}}

Score the candidate's skills match from 0 to 100:
- 100: Has all required skills and most preferred skills
- 75–99: Has all required skills, some preferred
- 50–74: Has most required skills (≥ 75%)
- 25–49: Has some required skills (25–74%)
- 0–24: Has few or no required skills

Consider semantic equivalents (e.g. "React" = "ReactJS" = "React.js"; "ML" = "Machine Learning").
If screening form answers are present, treat the candidate's self-reported programming language and fluency as evidence, but weigh demonstrated experience higher than self-assessment.

Return ONLY a JSON object:
{
  "score": number between 0 and 100,
  "matchedRequired": ["list of matched required skills"],
  "matchedPreferred": ["list of matched preferred skills"],
  "reasoning": "one paragraph explaining the score"
}
```

`{{form_answers_section}}` is either empty or:
```
Screening form answers (incorporate into your assessment):
Q: <question header text>
A: <answer>

Q: ...
A: ...
```

### `src/prompts/score-relevance.txt` (Phase 4)

```
You are evaluating how well a candidate fits a specific role based on their overall background.

Job title: {{job_title}}
Job description: {{job_description}}

Candidate summary: {{candidate_summary}}
Candidate skills: {{candidate_skills}}
Relevant experience (years, as parsed): {{relevant_experience_years}}
Candidate experience: {{candidate_experience_json}}
Candidate education: {{candidate_education_json}}
Notable projects: {{candidate_projects_json}}
{{form_answers_section}}

Score the candidate's role relevance from 0 to 100:
- 100: Exceptional fit — background strongly aligns with the role's needs
- 75–99: Strong fit — most of the background is directly relevant
- 50–74: Moderate fit — some relevant background, some gaps
- 25–49: Weak fit — limited relevant experience for this specific role
- 0–24: Poor fit — background does not match the role

If screening form answers are present, use them as signal for motivation, clarity of thinking and depth (for example the quality of the startup idea and the reasoning about Big Tech), in addition to the resume.

Return ONLY a JSON object:
{
  "score": number between 0 and 100,
  "reasoning": "one paragraph explaining the score in the context of this specific role"
}
```

### `src/prompts/parse-feedback-doc.txt` (Phase 5)

```
You are extracting structured interview feedback from a document written by an interview panel.

Candidate: {{candidate_name}}
Role: {{job_title}}

The document may contain feedback from one or more interviewers. Each interviewer's section usually starts with their name (e.g. "Sai", "Vivek:", "## Gunjan", "Feedback from Vivek"). Each section may contain:
- an overall rating on a 1–4 scale: 1 = Strongly Don't Recommend, 2 = Don't Recommend, 3 = Recommend, 4 = Strongly Recommend
  (the rating may be written as a number, as the label, or as "3/4"; map labels to numbers; if written on a different scale such as "8/10", convert proportionally and round: 1–2.5→1, 2.6–5→2, 5.1–7.5→3, 7.6–10→4)
- optional per-criteria scores out of 10: Communication, Leadership, Problem Design, Problem Solving, Programming, System Design, GTM Strategy, Analytics & Data
- free-text recommendation notes

The document may also contain a final hiring decision (Hire / Reject / Hold / Selected / Not selected / On hold) with notes.

Return ONLY a JSON object:
{
  "feedbacks": [
    {
      "interviewerName": "string",
      "rating": 1 | 2 | 3 | 4 | null,
      "criteriaScores": {
        "communication": number 0-10 or null, "leadership": number or null,
        "problemDesign": number or null, "problemSolving": number or null,
        "programming": number or null, "systemDesign": number or null,
        "gtmStrategy": number or null, "analyticsData": number or null
      },
      "notes": "string — the interviewer's notes verbatim (may be empty)"
    }
  ],
  "hiringDecision": "HIRE" | "REJECT" | "HOLD" | null,
  "decisionNotes": "string or null"
}

Rules:
- One entry per interviewer; if the same interviewer appears twice, merge into one entry
- If no interviewer name is given for a section, use "Interviewer 1", "Interviewer 2", ...
- Do not invent ratings or scores that are not in the text — use null
- Keep notes verbatim; do not summarise
- Do NOT include any text outside the JSON object

Document text:
{{doc_text}}
```

## Model Configuration

| Setting | Env var | Default | Notes |
|---|---|---|---|
| Primary model | `OPENAI_MODEL` | `gpt-4o-mini` | Any OpenAI-compat model slug |
| Primary base URL | `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Override for custom routers |
| Primary key | `OPENAI_API_KEY` | (required if using primary) | |
| Backup model | `GEMINI_MODEL` | `gemini-1.5-flash` | |
| Backup key | `GEMINI_API_KEY` | (required if primary absent) | |

At least one of `OPENAI_API_KEY` or `GEMINI_API_KEY` must be set; `config.ts` throws at startup otherwise. Model slug is verified at startup by a minimal probe call ("Reply with the word OK.", `maxTokens: 5`).

## Observability

Every LLM call emits a structured pino log entry with:
- `operation`: `"ai.parse"`, `"ai.score.skills"`, `"ai.score.relevance"`, or `"ai.parse-feedback-doc"`
- `provider`, `model`, `durationMs`, `promptTokens`, `completionTokens`
- entity id: `candidateId`, `applicationId`, or `fileId` (feedback doc)
- when invoked from a sync: `syncRunId`, `jobId`
- `error` (if failed): code + message

The sync emits one summary log per run (`operation: "sync.job"`) with the report counters, `apiCalls`, and the number of LLM calls made (`aiParseCalls`, `aiScoreCalls`, `aiFeedbackCalls`). No tracing platform beyond pino is required at this scale.
