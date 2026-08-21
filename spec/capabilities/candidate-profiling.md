# Capability: Candidate Profiling

## What It Does
Turns an applicant's resume and cover letter into a fully-fleshed structured profile in which
**every material claim cites the exact source span it came from**, together with explicit
risk flags and a named list of anything it could not determine.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Resume text with stable character offsets | text | Attachment text extraction | Yes (or manually pasted) |
| Cover letter | text | Email body or a second attachment | No |
| Original attachment bytes | file | File store | Yes |
| Manual correction to a field | text | User, on the dossier | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Structured profile (identity, contacts, links, summary, positions, education, skills, years) | record | Database (`extractions`) |
| One evidence link per material claim (source, verbatim quote, character span, verified flag) | records | Database (`profile_claims`) |
| Risk flags with severity and detail | records | Database (`risk_flags`) |
| Named unknowns | list | Application `needs_attention` |
| Cost and decision entries | records | Cost ledger + decision log |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| LLM (fast tier) | **One batched extraction call** over resume + cover letter | Retry with backoff; one schema-repair attempt; then `needs_attention` naming the shape failure, with the raw output kept for inspection |

## Business Rules
- **One call per artifact.** Never a per-field or per-line loop, never a multi-pass
  verify/critique chain.
- **Never re-extract the same content.** Extraction is keyed by the resume content hash plus
  the email-body hash plus the prompt version; a repeat is a cache hit with zero LLM cost,
  recorded as such in the decision log.
- Every material claim must carry evidence: the artifact it came from and a **verbatim**
  quote with character offsets. A quote that is not a verbatim substring of that artifact is
  kept but marked unverified and badged in the UI — fabricated evidence is never displayed as
  verified.
- Risk flags (employment gap, job-hopping, claims unsupported by the evidence,
  over-qualification, under-qualification) are produced by the **same single call** — no extra
  round trip.
- The profile summary is **neutral and factual**. No judgement, no recommendation, no
  suitability language.
- Text extraction failure (corrupt, encrypted, scanned-image, or legacy `.doc`) yields
  `needs_attention: resume_text` naming the exact cause; the original file remains
  downloadable and the user may paste text manually, which resumes profiling.
- Truncation of over-long input is recorded as a named unknown, never silent.
- A human correction to any extracted field overwrites the value, clears the matching unknown,
  and is recorded in the decision log as a human correction with actor and timestamp — it is
  never overwritten by a later AI run.

## Success Criteria
- [ ] Extracting a real PDF resume produces a non-empty name, at least one email, and at
      least one position, or names each missing one in `could_not_determine` — never absent
      and unflagged.
- [ ] 100% of returned evidence quotes are verbatim substrings of the cited artifact, or are
      persisted with `evidence_verified = false`.
- [ ] Clicking any evidence chip on the dossier highlights the exact cited span in the source
      panel at the stored character offsets.
- [ ] The employment-gap fixture raises a gap risk flag; the five-jobs-in-four-years fixture
      raises job-hopping; the fixture whose cover letter claims an unsupported qualification
      raises an unverified-claim flag.
- [ ] Re-running the pipeline on the same resume bytes produces a decision-log entry with
      outcome `cache_hit` and adds **zero** rows to the cost ledger.
- [ ] The encrypted-PDF and scanned-image fixtures each produce `needs_attention:
      resume_text` naming the cause, the original file still downloads, and pasting text
      manually completes the profile.
- [ ] A model response that violates the schema is repaired once; a second violation produces
      a named unknown and stores the raw output — it never produces a silent partial profile.
