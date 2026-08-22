# Agent Design: Zer0-ATS

## AI-Native Lens

Zer0-ATS is an **AI-augmented application** (pattern outcome 2): a conventional CRUD/pipeline app with two specific AI-powered capabilities that cannot be replaced by deterministic logic. Every other capability (pipeline stages, email sending, form builder, CSV import, settings) is conventional and has no LLM dependency.

The two AI capabilities are:
1. **Resume Parsing** — extract structured profile from unstructured document text
2. **Application Scoring** — score a candidate against a job's criteria, including semantic skills matching and role relevance assessment

Both capabilities are invoked server-side from API route handlers. Neither requires a persistent agent loop or multi-turn reasoning. The scoring re-runs when form answers arrive, incorporating them as additional context.

## Patterns Applied

### Capability 1: Resume Parsing

**Pattern used: Prompt Chaining (#1) + Guardrails (#18) + Exception Handling (#12) + Observability (#19)**

Rationale for Prompt Chaining over ReAct: resume parsing is a single deterministic transform — unstructured text in, structured JSON out. There are no tools to call and no branching needed. ReAct adds latency and complexity with no upside for a fixed transform.

#### Pipeline (implemented in `src/lib/ai/parse-resume.ts`)

```
Step 1: Load prompt
  read file: src/prompts/parse-resume.txt
  inject: {{ resume_text }} = rawResumeText from DB

Step 2: LLM call (primary: OpenAI-compat; fallback: Gemini)
  model: config.OPENAI_MODEL
  temperature: 0  (deterministic extraction, not creative)
  max_tokens: 2000
  response_format: { type: "json_object" }

Step 3: Guardrail — validate output
  parse JSON from LLM response
  validate against ParsedResumeSchema (Zod):
    firstName: string
    lastName: string
    email: string (must be valid email format)
    phone: string | null
    linkedinUrl: string | null
    location: string | null
    currentTitle: string | null
    summary: string (min 50 chars)
    skills: string[] (min 0, max 50 items)
    totalExperienceYears: number (min 0, max 60)
    experienceEntries: ExperienceEntry[]
    educationEntries: EducationEntry[]
    educationLevel: "NONE" | "ASSOCIATE" | "BACHELOR" | "MASTER" | "PHD"
  on validation failure: throw ParseError with the raw response for logging

Step 4: Write to DB
  upsert CandidateProfile (delete old + create new if exists)
  update Candidate: firstName, lastName, email, phone, linkedinUrl, location
    (only if those fields were empty on the Candidate row — do not overwrite admin-provided values)
```

#### Error Handling (#12)

- On LLM primary failure (5xx, timeout): retry once with 2-second backoff, then fall back to Gemini adapter.
- On Gemini failure: throw `AiParseError` with `{ candidateId, provider, errorMessage }`. Route handler catches it, logs it, returns `{ error: { code: "AI_PARSE_FAILED" } }` to client.
- On JSON validation failure (malformed output): log raw LLM output at WARN level, throw `ParseValidationError`.
- On text extraction failure (scanned PDF, corrupt file): throw `TextExtractionError` before LLM call; candidate record is created with `resumeUrl` set but `rawResumeText = null`; profile is not created; score is not computed.

---

### Capability 2: Application Scoring

**Pattern used: Parallelization (#3) + Prompt Chaining (#1) + Guardrails (#18) + Exception Handling (#12) + Observability (#19)**

Scoring has four independent criteria. Two (skills match, role relevance) require an LLM because they need semantic understanding. Two (experience years, education level) are computed deterministically from structured profile data. The two LLM calls run in parallel to minimize latency.

Rationale for Parallelization over ReAct: the four criteria are independent — scoring skills does not depend on the result of scoring education. Parallel execution halves LLM latency compared to sequential calls.

#### Pipeline (implemented in `src/lib/ai/score-application.ts`)

```
Input: applicationId, includeFormAnswers (boolean)

Step 1: Load data
  fetch Application with: job (+ scoringCriteria), candidate (+ profile), formResponses

Step 2: Guard — profile must exist
  if CandidateProfile is null: throw MissingProfileError
  if ScoringCriteria is null: use default weights (0.3 / 0.25 / 0.2 / 0.25)

Step 3: Compute deterministic scores (synchronous, no LLM)
  experienceScore:
    if minExperienceYears is null: 100
    elif profile.totalExperienceYears >= minExperienceYears: 100
    elif profile.totalExperienceYears >= minExperienceYears * 0.75: 75
    elif profile.totalExperienceYears >= minExperienceYears * 0.5: 50
    else: 25
  educationScore:
    EDUCATION_RANK = { NONE:0, ASSOCIATE:1, BACHELOR:2, MASTER:3, PHD:4 }
    if EDUCATION_RANK[profile.educationLevel] >= EDUCATION_RANK[criteria.minEducationLevel]: 100
    elif EDUCATION_RANK[profile.educationLevel] == EDUCATION_RANK[criteria.minEducationLevel] - 1: 60
    else: 20

Step 4: Build LLM inputs for parallel calls
  skillsPrompt:
    load src/prompts/score-skills.txt
    inject: required_skills, preferred_skills, candidate_skills (from profile.skills)
    inject (if includeFormAnswers): form_answers_section (formatted Q&A from FormResponse)

  relevancePrompt:
    load src/prompts/score-relevance.txt
    inject: job_title, job_description, candidate_summary, candidate_skills,
            candidate_experience_entries (JSON), candidate_education_entries (JSON)
    inject (if includeFormAnswers): form_answers_section

Step 5: Parallel LLM calls (Promise.all)
  [skillsResult, relevanceResult] = await Promise.all([
    llmClient.chat(skillsPrompt, { temperature: 0, response_format: "json_object" }),
    llmClient.chat(relevancePrompt, { temperature: 0, response_format: "json_object" }),
  ])

Step 6: Guardrail — validate both outputs
  skillsResult must match SkillsScoreSchema (Zod):
    score: number (0–100)
    matchedRequired: string[]
    matchedPreferred: string[]
    reasoning: string
  relevanceResult must match RelevanceScoreSchema (Zod):
    score: number (0–100)
    reasoning: string

Step 7: Compute weighted total
  total = (
    skillsResult.score   * criteria.skillsWeight +
    experienceScore      * criteria.experienceWeight +
    educationScore       * criteria.educationWeight +
    relevanceResult.score * criteria.relevanceWeight
  )
  clamp total to [0, 100]

Step 8: Write to DB
  upsert ApplicationScore with all per-criterion scores + reasonings + includedFormAnswers flag
  update Application.updatedAt
```

#### Error Handling (#12)

- Either LLM call failure: retry once with 2-second backoff; fall back to Gemini on second failure.
- Both calls share the same primary/fallback LLM client.
- Partial failure (one call succeeds, one fails after retries): throw `ScoringError`. Do not write a partial score — leave the previous score intact.
- If profile is missing (candidate has no parsed resume yet): throw `MissingProfileError`, return 422 from the calling route with `{ error: { code: "PROFILE_MISSING" } }`.

---

## Patterns Considered and Rejected

| Pattern | Considered for | Decision |
|---|---|---|
| ReAct Loop (#17 + #5) | Resume parsing | Rejected — fixed transform, no tools needed, no branching. Prompt chain is the correct lower-complexity choice. |
| ReAct Loop (#17 + #5) | Scoring | Rejected — four criteria are independent; parallelization serves better and is cheaper. No tool calls needed after profile is structured. |
| Reflection (#4) | Parsing + Scoring | Rejected — adds a full extra round-trip on every operation. Guardrails + retries provide sufficient quality assurance for this use case. |
| Multi-Agent (#7) | Overall system | Rejected — one tool-use-free pipeline per operation is sufficient; separate agents would add latency and cost with no quality gain. |
| Memory Management (#8) | Candidate history | Rejected — the DB is the memory; the LLM does not need cross-session context; each scoring call is self-contained with all relevant data injected in-prompt. |
| Knowledge Retrieval / RAG (#14) | Skill matching | Rejected — required and preferred skills are injected directly into the prompt; the candidate skills list fits comfortably in context; no external knowledge base needed. |
| Planning (#6) | Any capability | Rejected — both AI capabilities have a fixed known procedure; planning overhead is unwarranted. |
| Learning and Adaptation (#9) | Score calibration | Rejected — no feedback loop signal is captured; admin adjusts weights manually. |
| LLM-Generated Code Execution (#22) | Score computation | Rejected — scoring is deterministic once skills/relevance scores are returned by LLM; no dynamic query generation needed. |
| MCP (#10) | Tool integration | Rejected — no external tools are needed for parsing or scoring; everything is in-process. |

## LLM Abstraction Layer (`src/lib/ai/client.ts`)

```typescript
interface LlmClient {
  chat(prompt: string, options: {
    temperature?: number;
    maxTokens?: number;
    responseFormat?: "text" | "json_object";
  }): Promise<{ content: string; usage: { promptTokens: number; completionTokens: number } }>;
}
```

Two adapters:
- `OpenAiCompatAdapter`: uses `openai` SDK with `baseURL = config.OPENAI_BASE_URL`, `apiKey = config.OPENAI_API_KEY`, `model = config.OPENAI_MODEL`.
- `GeminiAdapter`: uses `@google/generative-ai` SDK with `apiKey = config.GEMINI_API_KEY`, `model = config.GEMINI_MODEL`.

`createLlmClient()` factory returns `OpenAiCompatAdapter` if `OPENAI_API_KEY` is set; otherwise `GeminiAdapter`. At module load, `src/lib/config.ts` verifies at least one key is present; missing both throws at startup.

The `client.ts` module wraps every call with:
1. Structured log entry (before + after: operation, model, durationMs, tokens, error if any).
2. Retry-with-backoff on 429 / 5xx (1 retry, 2s delay).
3. Throws typed `LlmError` with `{ provider, statusCode, message }` on all failures.

## Prompt Files

Loaded at runtime via `fs.readFileSync` from `src/prompts/`. Template syntax: `{{variable_name}}` replaced by `renderPrompt(template, vars)` in `src/lib/ai/client.ts` before sending.

### `src/prompts/parse-resume.txt`

```
You are a resume parser. Extract structured information from the resume text below and return ONLY a valid JSON object — no prose, no markdown, no code fences.

Return exactly this structure:
{
  "firstName": "string",
  "lastName": "string",
  "email": "string",
  "phone": "string or null",
  "linkedinUrl": "string or null",
  "location": "string or null",
  "currentTitle": "string or null",
  "summary": "string — write a compelling 3–5 sentence professional summary of this candidate based on their resume",
  "skills": ["array", "of", "concrete", "technical", "skills", "tools", "and", "competencies"],
  "totalExperienceYears": number,
  "experienceEntries": [
    {
      "company": "string",
      "title": "string",
      "startDate": "YYYY-MM or YYYY",
      "endDate": "YYYY-MM or YYYY or null if current role",
      "description": "string or null"
    }
  ],
  "educationEntries": [
    {
      "institution": "string",
      "degree": "string or null",
      "field": "string or null",
      "graduationYear": number or null
    }
  ],
  "educationLevel": "NONE | ASSOCIATE | BACHELOR | MASTER | PHD"
}

Rules:
- skills: list concrete technologies, tools, languages, frameworks, certifications — NOT soft skills like "communication" or "teamwork"
- totalExperienceYears: sum non-overlapping work experience durations; round to one decimal
- educationLevel: highest degree attained
- summary: YOU write this — 3 to 5 sentences synthesizing this person's career and value
- Return null for fields that cannot be determined — never an empty string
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

Return ONLY a JSON object:
{
  "score": number between 0 and 100,
  "matchedRequired": ["list of matched required skills"],
  "matchedPreferred": ["list of matched preferred skills"],
  "reasoning": "one paragraph explaining the score"
}
```

`{{form_answers_section}}` is either empty string (initial score) or:
```
Screening form answers (incorporate into your assessment):
{{formatted_qa_pairs}}
```

### `src/prompts/score-relevance.txt`

```
You are evaluating how well a candidate fits a specific role based on their overall background.

Job title: {{job_title}}
Job description: {{job_description}}

Candidate summary: {{candidate_summary}}
Candidate skills: {{candidate_skills}}
Candidate experience: {{candidate_experience_json}}
Candidate education: {{candidate_education_json}}
{{form_answers_section}}

Score the candidate's role relevance from 0 to 100:
- 100: Exceptional fit — background strongly aligns with the role's needs
- 75–99: Strong fit — most of the background is directly relevant
- 50–74: Moderate fit — some relevant background, some gaps
- 25–49: Weak fit — limited relevant experience for this specific role
- 0–24: Poor fit — background does not match the role

Return ONLY a JSON object:
{
  "score": number between 0 and 100,
  "reasoning": "one paragraph explaining the score in the context of this specific role"
}
```

## Model Configuration

| Setting | Env var | Default | Notes |
|---|---|---|---|
| Primary model | `OPENAI_MODEL` | `gpt-4o-mini` | Any OpenAI-compat model slug |
| Primary base URL | `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Override for custom routers |
| Primary key | `OPENAI_API_KEY` | (required if using primary) | |
| Backup model | `GEMINI_MODEL` | `gemini-1.5-flash` | |
| Backup key | `GEMINI_API_KEY` | (required if primary absent) | |

At least one of `OPENAI_API_KEY` or `GEMINI_API_KEY` must be set; `config.ts` throws at startup otherwise.

Model slug is verified at startup by sending a minimal probe call ("Reply with the word OK.") with `maxTokens: 5`. If the primary model fails the probe, a startup warning is logged and the system falls back to Gemini for the probe; if both fail, startup throws.

## Observability

Every LLM call emits a structured pino log entry with:
- `operation`: `"ai.parse"` or `"ai.score.skills"` or `"ai.score.relevance"`
- `provider`: `"openai"` or `"gemini"`
- `model`: the model slug used
- `durationMs`: wall-clock time for the call
- `promptTokens`, `completionTokens`: from provider response
- `candidateId` or `applicationId`: entity being processed
- `error` (if failed): code + message

No tracing platform beyond pino is required (single-admin single-instance scale does not justify LangSmith or similar in Phase 1–3).
