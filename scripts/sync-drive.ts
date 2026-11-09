/**
 * pnpm sync:drive --job <jobId> | --all [--dry-run] [--json] [--strict]
 *
 * Runs syncJob / syncAll directly (trigger CLI; no HTTP, no session).
 * Prints one summary line per job (or the SyncReport JSON with --json) to
 * stdout; pino logs go to the process log stream. Exit codes:
 *   0 — every run completed (and, with --strict, no errors[])
 *   1 — a run FAILED, or --strict and errors[] non-empty
 *   2 — usage error, or Google is not connected / job not sync-ready
 */
import type { SyncReport } from "../src/types/prisma-json";

type LoadEnv = (path?: string) => void;
try {
  const loader = (process as unknown as { loadEnvFile?: LoadEnv }).loadEnvFile;
  if (typeof loader === "function") loader.call(process, ".env");
} catch {
  // .env is optional (env may already be set); Node < 20.12 has no loader.
}

interface Args {
  job: string | null;
  all: boolean;
  dryRun: boolean;
  json: boolean;
  strict: boolean;
}

function parseArgs(argv: string[]): Args | null {
  const args: Args = { job: null, all: false, dryRun: false, json: false, strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--job") {
      const v = argv[i + 1];
      if (!v) return null;
      args.job = v;
      i += 1;
    } else if (a?.startsWith("--job=")) args.job = a.slice("--job=".length);
    else if (a === "--all") args.all = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--json") args.json = true;
    else if (a === "--strict") args.strict = true;
    else return null;
  }
  if ((args.job === null) === !args.all) return null; // exactly one of --job / --all
  return args;
}

function usage(): void {
  process.stderr.write("Usage: pnpm sync:drive --job <jobId> | --all [--dry-run] [--json] [--strict]\n");
}

function summaryLine(title: string, r: SyncReport): string {
  const secs = ((r.durationMs ?? 0) / 1000).toFixed(1);
  const failed = r.finishedAt === null ? " [FAILED]" : "";
  return `${title}${r.dryRun ? " (dry run)" : ""}: created ${r.pulledCreated}, updated ${r.pulledUpdated}, pushed ${r.pushed}, conflicts ${r.conflicts}, archived ${r.archived}, errors ${r.errors.length} (${r.apiCalls} API calls, ${secs} s)${failed}`;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    usage();
    return 2;
  }
  // Imported after .env is loaded: src/lib/config.ts validates env at import time.
  const sync = await import("../src/lib/google/sync");
  const { prisma } = await import("../src/lib/prisma");

  const reports: { title: string; report: SyncReport; failed: boolean }[] = [];
  const skipped: { jobId: string; title: string; reason: string }[] = [];
  try {
    if (args.job) {
      const job = await prisma.job.findUnique({ where: { id: args.job }, select: { title: true } });
      const title = job?.title ?? args.job;
      try {
        reports.push({ title, report: await sync.syncJob(args.job, { dryRun: args.dryRun, trigger: "CLI" }), failed: false });
      } catch (e) {
        if (e instanceof sync.SyncFailedError) reports.push({ title, report: e.report, failed: true });
        else throw e;
      }
    } else {
      const result = await sync.syncAll({ dryRun: args.dryRun, trigger: "CLI" });
      const titles = new Map((await prisma.job.findMany({ select: { id: true, title: true } })).map((j) => [j.id, j.title]));
      for (const r of result.runs) {
        reports.push({ title: titles.get(r.jobId) ?? r.jobId, report: r, failed: r.finishedAt === null });
      }
      skipped.push(...result.skippedJobs);
    }
  } catch (e) {
    if (
      e instanceof sync.GoogleNotConnectedError ||
      e instanceof sync.GoogleNotConfiguredError ||
      e instanceof sync.DriveFolderNotLinkedError ||
      e instanceof sync.SheetNotConfiguredError ||
      e instanceof sync.SyncJobNotFoundError ||
      e instanceof sync.TabNotFoundError ||
      e instanceof sync.SyncInProgressError
    ) {
      process.stderr.write(`${e.name}: ${e.message}\n`);
      return 2;
    }
    throw e;
  } finally {
    await prisma.$disconnect();
  }

  if (args.json) {
    process.stdout.write(`${JSON.stringify(args.job ? reports[0]?.report ?? null : { runs: reports.map((r) => r.report), skippedJobs: skipped }, null, 2)}\n`);
  } else {
    for (const r of reports) process.stdout.write(`${summaryLine(r.title, r.report)}\n`);
    for (const s of skipped) process.stdout.write(`${s.title}: skipped (${s.reason})\n`);
  }
  const anyFailed = reports.some((r) => r.failed);
  const anyErrors = reports.some((r) => r.report.errors.length > 0);
  return anyFailed || (args.strict && anyErrors) ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
    process.exit(1);
  });
