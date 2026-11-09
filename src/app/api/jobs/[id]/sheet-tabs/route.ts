import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { extractFileId } from "@/lib/google/drive";
import { googleErrorResponse } from "@/lib/google/errors";
import { getSpreadsheetMeta, readHeaderRows } from "@/lib/google/sheets";
import { classifyTab, detectTabs } from "@/lib/google/sync/columns";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;

  const job = await prisma.job.findUnique({ where: { id }, select: { id: true, trackerSheetId: true } });
  if (!job) return err("NOT_FOUND", `Job ${id} not found`, 404);

  const override = new URL(req.url).searchParams.get("sheetId");
  let sheetId: string | null = job.trackerSheetId;
  if (override && override.trim()) {
    sheetId = extractFileId(override);
    if (!sheetId) return err("VALIDATION_ERROR", "sheetId is not a Sheets ID or URL", 422);
  }
  if (!sheetId) return err("SHEET_NOT_CONFIGURED", "Job has no tracker spreadsheet configured", 400);

  try {
    // 1 meta call + 1 batchGet of row 1 of every tab.
    const meta = await getSpreadsheetMeta(sheetId);
    const titles = meta.tabs.map((t) => t.title);
    const headerRows = await readHeaderRows(sheetId, titles);
    const tabs = meta.tabs.map((t) => {
      const headers = headerRows[t.title] ?? [];
      return { title: t.title, index: t.index, rowCount: t.rowCount, headers, looksLike: classifyTab(headers) };
    });
    const detected = detectTabs(tabs.map((t) => ({ title: t.title, headers: t.headers })));
    logger.info({ operation: "job.sheetTabs", jobId: id, sheetId, tabs: tabs.length }, "Sheet tabs listed");
    return ok({
      sheetId,
      title: meta.title,
      tabs,
      suggested: {
        responsesTabName: detected.responsesTabName,
        masterTabName: detected.masterTabName,
        statusTabName: detected.statusTabName,
      },
    });
  } catch (e) {
    const g = googleErrorResponse(e);
    if (g) return g;
    logger.error({ operation: "job.sheetTabs", jobId: id, errorMessage: e instanceof Error ? e.message : String(e) }, "Failed");
    return err("INTERNAL_ERROR", "Failed to read spreadsheet tabs", 500);
  }
}
