/**
 * SyncSnapshot read/write helpers (spec/data.md → SyncSnapshot). Snapshots are
 * the merge base; they are written only at the end of a successful, non-dry
 * run, in one transaction with `Job.lastSyncAt`.
 */
import type { SyncSnapshot } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SyncContext } from "./context";

export interface SnapshotEntry {
  applicationId: string;
  values: Record<string, string>;
  masterRowIndex: number | null;
  statusRowIndex: number | null;
  responsesRowIndex: number | null;
  masterRowHash: string | null;
  statusRowHash: string | null;
}

export interface LoadedSnapshot {
  applicationId: string;
  values: Record<string, string>;
  masterRowIndex: number | null;
  statusRowIndex: number | null;
  responsesRowIndex: number | null;
  masterRowHash: string | null;
  statusRowHash: string | null;
  syncedAt: Date;
}

export function parseSnapshotValues(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function toLoadedSnapshot(row: SyncSnapshot): LoadedSnapshot {
  return {
    applicationId: row.applicationId,
    values: parseSnapshotValues(row.values),
    masterRowIndex: row.masterRowIndex,
    statusRowIndex: row.statusRowIndex,
    responsesRowIndex: row.responsesRowIndex,
    masterRowHash: row.masterRowHash,
    statusRowHash: row.statusRowHash,
    syncedAt: row.syncedAt,
  };
}

/** All snapshots of the job's applications, keyed by applicationId. */
export async function loadSnapshots(jobId: string): Promise<Map<string, LoadedSnapshot>> {
  const rows = await prisma.syncSnapshot.findMany({ where: { application: { jobId } } });
  return new Map(rows.map((r) => [r.applicationId, toLoadedSnapshot(r)]));
}

/**
 * Upsert every entry and stamp `Job.lastSyncAt` / `lastSyncRunId` in ONE
 * transaction. Never called for dry runs.
 */
export async function commitSnapshots(ctx: SyncContext, entries: SnapshotEntry[]): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const e of entries) {
      const data = {
        values: JSON.stringify(e.values),
        masterRowIndex: e.masterRowIndex,
        statusRowIndex: e.statusRowIndex,
        responsesRowIndex: e.responsesRowIndex,
        masterRowHash: e.masterRowHash,
        statusRowHash: e.statusRowHash,
        syncedAt: ctx.clock,
        syncRunId: ctx.syncRunId,
      };
      await tx.syncSnapshot.upsert({
        where: { applicationId: e.applicationId },
        create: { applicationId: e.applicationId, ...data },
        update: data,
      });
    }
    await tx.job.update({
      where: { id: ctx.job.id },
      data: { lastSyncAt: ctx.clock, lastSyncRunId: ctx.syncRunId },
    });
  });
}

/**
 * spec/api.md → GET /api/applications/[id] `sync.pendingPush`: no snapshot, or
 * any of the application / candidate / profile `updatedAt` or the score's
 * `scoredAt` is newer than `snapshot.syncedAt`.
 */
export function computePendingPush(input: {
  snapshotSyncedAt: Date | null;
  applicationUpdatedAt: Date;
  candidateUpdatedAt: Date;
  profileUpdatedAt: Date | null;
  scoredAt: Date | null;
}): boolean {
  if (!input.snapshotSyncedAt) return true;
  const base = input.snapshotSyncedAt.getTime();
  const stamps = [input.applicationUpdatedAt, input.candidateUpdatedAt, input.profileUpdatedAt, input.scoredAt];
  return stamps.some((d) => d !== null && d.getTime() > base);
}
