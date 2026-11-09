import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

vi.mock("nodemailer", async () => {
  const mock = await import("nodemailer-mock");
  return {
    default: { createTransport: mock.createTransport },
    createTransport: mock.createTransport,
  };
});

const FORM_URL = "https://forms.gle/test-form";
const CALENDLY_URL = "https://calendly.com/smalltech/panel";

async function seedBase(overrides: { screeningFormUrl?: string | null } = {}) {
  const { prisma } = await import("@/lib/prisma");
  const { ensureDefaultTemplates } = await import("@/lib/email/default-templates");

  await prisma.emailLog.deleteMany();
  await prisma.stageHistory.deleteMany();
  await prisma.interviewFeedback.deleteMany();
  await prisma.formResponse.deleteMany();
  await prisma.applicationScore.deleteMany();
  await prisma.application.deleteMany();
  await prisma.candidateProfile.deleteMany();
  await prisma.candidate.deleteMany();
  await prisma.scoringCriteria.deleteMany();
  await prisma.job.deleteMany();
  await prisma.emailTemplate.deleteMany();
  await prisma.orgSettings.deleteMany();

  await prisma.orgSettings.create({
    data: {
      id: "singleton",
      name: "smallTech",
      timezone: "Asia/Kolkata",
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpUser: "test@example.com",
      smtpPass: "testpass",
      smtpFromName: "smallTech Hiring",
      smtpFromEmail: "hiring@example.com",
    },
  });
  await ensureDefaultTemplates(prisma);

  const job = await prisma.job.create({
    data: {
      title: "AI Engineer",
      status: "OPEN",
      screeningFormUrl: overrides.screeningFormUrl === undefined ? FORM_URL : overrides.screeningFormUrl,
      calendlyUrl: CALENDLY_URL,
    },
  });
  return { prisma, job };
}

let counter = 0;
async function makeApp(
  jobId: string,
  stage: string,
  extra: { interviewAt?: Date | null; firstName?: string } = {}
) {
  const { prisma } = await import("@/lib/prisma");
  counter += 1;
  const candidate = await prisma.candidate.create({
    data: {
      firstName: extra.firstName ?? `Cand${counter}`,
      lastName: "Test",
      email: `cand${counter}-${Date.now()}@example.com`,
    },
  });
  const app = await prisma.application.create({
    data: { candidateId: candidate.id, jobId, stage, interviewAt: extra.interviewAt ?? null },
  });
  await prisma.stageHistory.create({ data: { applicationId: app.id, fromStage: null, toStage: "NEW" } });
  return app;
}

async function postAction(applicationId: string, body: unknown) {
  const { POST } = await import("@/app/api/applications/[id]/emails/route");
  const req = new NextRequest(`http://localhost/api/applications/${applicationId}/emails`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ id: applicationId }) });
}

describe("POST /api/applications/[id]/emails", () => {
  beforeEach(async () => {
    const mock = await import("nodemailer-mock");
    mock.mock.reset();
  });

  it("SCREENING on NEW → sent, stage SCREENING_SENT, screeningSentAt set, EmailLog SENT", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "NEW", { firstName: "Asha" });

    const res = await postAction(app.id, { type: "SCREENING" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.ok).toBe(true);
    expect(json.data.resolvedType).toBe("SCREENING");
    expect(json.data.stage).toBe("SCREENING_SENT");

    const fresh = await prisma.application.findUnique({ where: { id: app.id } });
    expect(fresh!.stage).toBe("SCREENING_SENT");
    expect(fresh!.screeningSentAt).not.toBeNull();

    const logs = await prisma.emailLog.findMany({ where: { applicationId: app.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0].status).toBe("SENT");
    expect(logs[0].type).toBe("SCREENING");
    expect(logs[0].id).toBe(json.data.emailLogId);
    expect(logs[0].subject).toBe("Next Step in Your Application – AI Engineer");

    const history = await prisma.stageHistory.findFirst({
      where: { applicationId: app.id, toStage: "SCREENING_SENT" },
    });
    expect(history?.note).toBe("Screening email sent");

    const mock = await import("nodemailer-mock");
    const sent = mock.mock.getSentMail();
    expect(sent).toHaveLength(1);
    expect(String(sent[0].html)).toContain("Hi Asha,");
    expect(String(sent[0].html)).toContain(FORM_URL);
    expect(String(sent[0].html)).toContain("replicable success");
  });

  it("SCREENING re-send on SCREENING_SENT stays in stage and logs a second SENT row", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "NEW");
    await postAction(app.id, { type: "SCREENING" });
    const res = await postAction(app.id, { type: "SCREENING" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.stage).toBe("SCREENING_SENT");
    const logs = await prisma.emailLog.count({ where: { applicationId: app.id, status: "SENT" } });
    expect(logs).toBe(2);
  });

  it("SCREENING with job.screeningFormUrl null → 400 FORM_URL_NOT_CONFIGURED", async () => {
    const { prisma, job } = await seedBase({ screeningFormUrl: null });
    const app = await makeApp(job.id, "NEW");
    const res = await postAction(app.id, { type: "SCREENING" });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("FORM_URL_NOT_CONFIGURED");
    expect(await prisma.emailLog.count()).toBe(0);
    const fresh = await prisma.application.findUnique({ where: { id: app.id } });
    expect(fresh!.stage).toBe("NEW");
  });

  it("REJECTION on FORM_FILLED → PRE_INTERVIEW template, stage REJECTED, hiringDecision REJECT", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "FORM_FILLED");
    const res = await postAction(app.id, { type: "REJECTION" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.ok).toBe(true);
    expect(json.data.resolvedType).toBe("REJECTION_PRE_INTERVIEW");
    expect(json.data.stage).toBe("REJECTED");

    const fresh = await prisma.application.findUnique({ where: { id: app.id } });
    expect(fresh!.stage).toBe("REJECTED");
    expect(fresh!.hiringDecision).toBe("REJECT");
    expect(fresh!.decidedAt).not.toBeNull();
    const history = await prisma.stageHistory.findFirst({
      where: { applicationId: app.id, toStage: "REJECTED" },
    });
    expect(history?.note).toBe("Rejection email sent");
  });

  it("REJECTION when StageHistory has INTERVIEW_SCHEDULED → POST_INTERVIEW template", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "SHORTLISTED");
    await prisma.stageHistory.create({
      data: { applicationId: app.id, fromStage: "SHORTLISTED", toStage: "INTERVIEW_SCHEDULED" },
    });
    const res = await postAction(app.id, { type: "REJECTION" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.resolvedType).toBe("REJECTION_POST_INTERVIEW");
    const log = await prisma.emailLog.findFirst({ where: { applicationId: app.id } });
    expect(log!.type).toBe("REJECTION_POST_INTERVIEW");
  });

  it("REJECTION re-send on REJECTED is allowed and does not add a StageHistory row", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "REJECTED");
    const before = await prisma.stageHistory.count({ where: { applicationId: app.id } });
    const res = await postAction(app.id, { type: "REJECTION" });
    expect(res.status).toBe(200);
    expect((await res.json()).data.stage).toBe("REJECTED");
    expect(await prisma.stageHistory.count({ where: { applicationId: app.id } })).toBe(before);
  });

  it("INTERVIEW_REMINDER without interviewAt → 400 INTERVIEW_NOT_SCHEDULED", async () => {
    const { job } = await seedBase();
    const app = await makeApp(job.id, "INTERVIEW_SCHEDULED");
    const res = await postAction(app.id, { type: "INTERVIEW_REMINDER" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INTERVIEW_NOT_SCHEDULED");
  });

  it("INTERVIEW_REMINDER with interviewAt renders the formatted date in the subject", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "INTERVIEW_SCHEDULED", {
      interviewAt: new Date("2026-09-15T09:00:00Z"),
    });
    const res = await postAction(app.id, { type: "INTERVIEW_REMINDER" });
    expect(res.status).toBe(200);
    const log = await prisma.emailLog.findFirst({ where: { applicationId: app.id } });
    expect(log!.status).toBe("SENT");
    expect(log!.subject).toMatch(/Tue, 15 Sep 2026 at 2:30 pm/);
  });

  it("SHORTLIST on NEW without force → 400 STAGE_NOT_ELIGIBLE with details.currentStage", async () => {
    const { job } = await seedBase();
    const app = await makeApp(job.id, "NEW");
    const res = await postAction(app.id, { type: "SHORTLIST" });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("STAGE_NOT_ELIGIBLE");
    expect(json.error.details.currentStage).toBe("NEW");
  });

  it("SHORTLIST on NEW with force → sent using the calendly link", async () => {
    const { job } = await seedBase();
    const app = await makeApp(job.id, "NEW");
    const res = await postAction(app.id, { type: "SHORTLIST", force: true });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.ok).toBe(true);
    expect(json.data.stage).toBe("NEW");
    const mock = await import("nodemailer-mock");
    expect(String(mock.mock.getSentMail()[0].html)).toContain(CALENDLY_URL);
  });

  it("SHORTLIST with no Calendly link on job or settings → 400 CALENDLY_NOT_CONFIGURED", async () => {
    const { prisma, job } = await seedBase();
    await prisma.job.update({ where: { id: job.id }, data: { calendlyUrl: null } });
    const app = await makeApp(job.id, "SHORTLISTED");
    const res = await postAction(app.id, { type: "SHORTLIST" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("CALENDLY_NOT_CONFIGURED");
  });

  it("HIRED → 400 TERMINAL_STAGE", async () => {
    const { job } = await seedBase();
    const app = await makeApp(job.id, "HIRED");
    const res = await postAction(app.id, { type: "REJECTION" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("TERMINAL_STAGE");
  });

  it("SMTP not configured → 400 SMTP_NOT_CONFIGURED, no EmailLog", async () => {
    const { prisma, job } = await seedBase();
    await prisma.orgSettings.update({ where: { id: "singleton" }, data: { smtpHost: null } });
    const app = await makeApp(job.id, "NEW");
    const res = await postAction(app.id, { type: "SCREENING" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("SMTP_NOT_CONFIGURED");
    expect(await prisma.emailLog.count()).toBe(0);
  });

  it("SMTP failure → 200 ok:false, stage unchanged, EmailLog FAILED", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "NEW");
    const mock = await import("nodemailer-mock");
    mock.mock.setShouldFailOnce();

    const res = await postAction(app.id, { type: "SCREENING" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.ok).toBe(false);
    expect(json.data.resolvedType).toBe("SCREENING");
    expect(typeof json.data.error).toBe("string");

    const fresh = await prisma.application.findUnique({ where: { id: app.id } });
    expect(fresh!.stage).toBe("NEW");
    expect(fresh!.screeningSentAt).toBeNull();
    const log = await prisma.emailLog.findUnique({ where: { id: json.data.emailLogId } });
    expect(log!.status).toBe("FAILED");
    expect(log!.errorMessage).toBeTruthy();
  });

  it("unknown application → 404", async () => {
    await seedBase();
    const res = await postAction("nope", { type: "SCREENING" });
    expect(res.status).toBe(404);
  });

  it("invalid type → 422 VALIDATION_ERROR", async () => {
    const { job } = await seedBase();
    const app = await makeApp(job.id, "NEW");
    const res = await postAction(app.id, { type: "APPLICATION_RECEIVED" });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
  });
});

describe("POST /api/email/send (alias)", () => {
  it("behaves like the per-application route", async () => {
    const { prisma, job } = await seedBase();
    const app = await makeApp(job.id, "NEW");
    const { POST } = await import("@/app/api/email/send/route");
    const req = new NextRequest("http://localhost/api/email/send", {
      method: "POST",
      body: JSON.stringify({ applicationId: app.id, type: "SCREENING" }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect((await res.json()).data.stage).toBe("SCREENING_SENT");
    expect((await prisma.application.findUnique({ where: { id: app.id } }))!.stage).toBe("SCREENING_SENT");
  });
});

describe("POST /api/jobs/[id]/emails/bulk", () => {
  async function postBulk(jobId: string, body: unknown) {
    const { POST } = await import("@/app/api/jobs/[id]/emails/bulk/route");
    const req = new NextRequest(`http://localhost/api/jobs/${jobId}/emails/bulk`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });
    return POST(req, { params: Promise.resolve({ id: jobId }) });
  }

  it("explicit IDs: three NEW + one SHORTLISTED → sent 3, one skipped STAGE_NOT_ELIGIBLE", async () => {
    const { prisma, job } = await seedBase();
    const a1 = await makeApp(job.id, "NEW");
    const a2 = await makeApp(job.id, "NEW");
    const a3 = await makeApp(job.id, "NEW");
    const a4 = await makeApp(job.id, "SHORTLISTED");

    const res = await postBulk(job.id, {
      type: "SCREENING",
      applicationIds: [a1.id, a2.id, a3.id, a4.id],
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.requested).toBe(4);
    expect(json.data.sent).toBe(3);
    expect(json.data.failed).toEqual([]);
    expect(json.data.skipped).toHaveLength(1);
    expect(json.data.skipped[0].reason).toBe("STAGE_NOT_ELIGIBLE");
    expect(json.data.skipped[0].applicationId).toBe(a4.id);
    expect(json.data.skipped[0].candidateName).toContain("Test");

    const stages = await prisma.application.findMany({
      where: { id: { in: [a1.id, a2.id, a3.id] } },
      select: { stage: true },
    });
    expect(stages.every((s) => s.stage === "SCREENING_SENT")).toBe(true);
    expect(await prisma.emailLog.count({ where: { status: "SENT" } })).toBe(3);
  });

  it("default selection picks only NEW applications of this job", async () => {
    const { job } = await seedBase();
    await makeApp(job.id, "NEW");
    await makeApp(job.id, "SCREENING_SENT");
    const res = await postBulk(job.id, { type: "SCREENING" });
    const json = await res.json();
    expect(json.data.requested).toBe(1);
    expect(json.data.sent).toBe(1);
  });

  it("IDs from another job are skipped NOT_IN_JOB", async () => {
    const { prisma, job } = await seedBase();
    const other = await prisma.job.create({ data: { title: "Other", screeningFormUrl: FORM_URL } });
    const foreign = await makeApp(other.id, "NEW");
    const res = await postBulk(job.id, { type: "SCREENING", applicationIds: [foreign.id] });
    const json = await res.json();
    expect(json.data.sent).toBe(0);
    expect(json.data.skipped[0]).toMatchObject({ applicationId: foreign.id, reason: "NOT_IN_JOB" });
  });

  it("job without form URL → 400 FORM_URL_NOT_CONFIGURED before sending anything", async () => {
    const { prisma, job } = await seedBase({ screeningFormUrl: null });
    await makeApp(job.id, "NEW");
    const res = await postBulk(job.id, { type: "SCREENING" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("FORM_URL_NOT_CONFIGURED");
    expect(await prisma.emailLog.count()).toBe(0);
  });

  it("one SMTP failure does not stop the batch", async () => {
    const { job } = await seedBase();
    await makeApp(job.id, "NEW");
    await makeApp(job.id, "NEW");
    const mock = await import("nodemailer-mock");
    mock.mock.setShouldFailOnce();
    const res = await postBulk(job.id, { type: "SCREENING" });
    const json = await res.json();
    expect(json.data.sent).toBe(1);
    expect(json.data.failed).toHaveLength(1);
  });

  it("unknown job → 404", async () => {
    await seedBase();
    const res = await postBulk("nope", { type: "SCREENING" });
    expect(res.status).toBe(404);
  });
});

describe("Email template routes", () => {
  it("GET /api/email-templates returns six in EMAIL_TYPES order with variables", async () => {
    const { prisma } = await seedBase();
    await prisma.emailTemplate.deleteMany();
    const { EMAIL_TYPES } = await import("@/types/prisma-json");
    const { GET } = await import("@/app/api/email-templates/route");
    const res = await GET(new NextRequest("http://localhost/api/email-templates"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.map((t: { type: string }) => t.type)).toEqual([...EMAIL_TYPES]);
    const screening = json.data[0];
    expect(screening.variables).toHaveLength(7);
    expect(screening.variables.find((v: { name: string }) => v.name === "form_link").required).toBe(true);
    expect(screening.variables.find((v: { name: string }) => v.name === "calendly_link").required).toBe(false);
    const shortlist = json.data.find((t: { type: string }) => t.type === "SHORTLIST");
    expect(shortlist.variables.find((v: { name: string }) => v.name === "calendly_link").required).toBe(true);
  });

  it("GET does not overwrite an edited template", async () => {
    const { prisma } = await seedBase();
    const t = await prisma.emailTemplate.findUnique({ where: { type: "SCREENING" } });
    await prisma.emailTemplate.update({ where: { id: t!.id }, data: { subject: "Custom {{form_link}}" } });
    const { GET } = await import("@/app/api/email-templates/route");
    const json = await (await GET(new NextRequest("http://localhost/api/email-templates"))).json();
    expect(json.data[0].subject).toBe("Custom {{form_link}}");
  });

  it("PUT SCREENING template without {{form_link}} → 422", async () => {
    const { prisma } = await seedBase();
    const t = await prisma.emailTemplate.findUnique({ where: { type: "SCREENING" } });
    const { PUT } = await import("@/app/api/email-templates/[id]/route");
    const req = new NextRequest(`http://localhost/api/email-templates/${t!.id}`, {
      method: "PUT",
      body: JSON.stringify({ body: "<p>Hi {{first_name}}, no link here.</p>" }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await PUT(req, { params: Promise.resolve({ id: t!.id }) });
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.details.missingVariables).toEqual(["form_link"]);
  });

  it("PUT with the required variable succeeds", async () => {
    const { prisma } = await seedBase();
    const t = await prisma.emailTemplate.findUnique({ where: { type: "SCREENING" } });
    const { PUT } = await import("@/app/api/email-templates/[id]/route");
    const req = new NextRequest(`http://localhost/api/email-templates/${t!.id}`, {
      method: "PUT",
      body: JSON.stringify({ body: "<p>Form: {{form_link}}</p>" }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await PUT(req, { params: Promise.resolve({ id: t!.id }) });
    expect(res.status).toBe(200);
    expect((await res.json()).data.body).toBe("<p>Form: {{form_link}}</p>");
  });

  it("preview without applicationId uses sample values", async () => {
    await seedBase();
    const { POST } = await import("@/app/api/email-templates/preview/route");
    const req = new NextRequest("http://localhost/api/email-templates/preview", {
      method: "POST",
      body: JSON.stringify({ type: "SHORTLIST" }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.subject).toContain("AI Engineer");
    expect(json.data.subject).toContain("smallTech");
    expect(json.data.html).toContain("Hi Priya,");
    expect(json.data.html).toContain("https://calendly.com/example");
    expect(json.data.missingVariables).toEqual([]);
  });

  it("preview with applicationId reports variables that resolved empty", async () => {
    const { job } = await seedBase();
    const app = await makeApp(job.id, "SHORTLISTED", { firstName: "Ravi" });
    const { POST } = await import("@/app/api/email-templates/preview/route");
    const req = new NextRequest("http://localhost/api/email-templates/preview", {
      method: "POST",
      body: JSON.stringify({
        type: "INTERVIEW_REMINDER",
        applicationId: app.id,
        subject: "Unsaved {{role_title}} {{interview_datetime}}",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.subject).toBe("Unsaved AI Engineer ");
    expect(json.data.html).toContain("Hi Ravi,");
    expect(json.data.missingVariables).toEqual(["interview_datetime"]);
  });
});
