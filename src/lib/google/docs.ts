/**
 * Google Docs wrappers (Phase 5). Plain text only — no styling.
 */
import { google, type docs_v1 } from "googleapis";
import { getAuthorizedClient } from "@/lib/google/auth";
import { withGoogleRetry } from "@/lib/google/errors";
import { MIME_DOC, getFile, webViewLinkFor } from "@/lib/google/drive";

async function docsClient(): Promise<docs_v1.Docs> {
  const auth = await getAuthorizedClient();
  return google.docs({ version: "v1", auth });
}

/** Create an empty Google Doc in `parentFolderId`, then insert `bodyText`. */
export async function createDoc(
  parentFolderId: string,
  title: string,
  bodyText: string
): Promise<{ id: string; webViewLink: string }> {
  const auth = await getAuthorizedClient();
  const drive = google.drive({ version: "v3", auth });
  const { data } = await withGoogleRetry("drive", "files.create", () =>
    drive.files.create({
      requestBody: { name: title, mimeType: MIME_DOC, parents: [parentFolderId] },
      fields: "id,webViewLink",
      supportsAllDrives: true,
    })
  );
  const id = data.id ?? "";
  if (bodyText.length > 0) {
    const docs = google.docs({ version: "v1", auth });
    await withGoogleRetry("docs", "documents.batchUpdate", () =>
      docs.documents.batchUpdate({
        documentId: id,
        requestBody: { requests: [{ insertText: { location: { index: 1 }, text: bodyText } }] },
      })
    );
  }
  return { id, webViewLink: data.webViewLink ?? webViewLinkFor(id, "doc") };
}

function collectParagraphs(elements: docs_v1.Schema$StructuralElement[] | undefined, out: string[]): void {
  for (const el of elements ?? []) {
    if (el.paragraph) {
      const text = (el.paragraph.elements ?? []).map((e) => e.textRun?.content ?? "").join("");
      out.push(text.replace(/\n$/, ""));
    } else if (el.table) {
      for (const row of el.table.tableRows ?? []) {
        for (const cell of row.tableCells ?? []) collectParagraphs(cell.content, out);
      }
    } else if (el.tableOfContents) {
      collectParagraphs(el.tableOfContents.content, out);
    }
  }
}

/** Document body as plain text: paragraphs (incl. table cells) joined by "\n". */
export async function getDocText(id: string): Promise<string> {
  const docs = await docsClient();
  const { data } = await withGoogleRetry("docs", "documents.get", () => docs.documents.get({ documentId: id }));
  const out: string[] = [];
  collectParagraphs(data.body?.content, out);
  return out.join("\n");
}

/** Replace the whole body with `bodyText` in a single batchUpdate. */
export async function replaceDocBody(id: string, bodyText: string): Promise<void> {
  const docs = await docsClient();
  const { data } = await withGoogleRetry("docs", "documents.get", () =>
    docs.documents.get({ documentId: id, fields: "body.content.endIndex" })
  );
  const content = data.body?.content ?? [];
  const endIndex = content.length > 0 ? (content[content.length - 1].endIndex ?? 1) : 1;
  const requests: docs_v1.Schema$Request[] = [];
  // The final newline of a document cannot be deleted, hence end - 1.
  if (endIndex - 1 > 1) {
    requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex: endIndex - 1 } } });
  }
  if (bodyText.length > 0) {
    requests.push({ insertText: { location: { index: 1 }, text: bodyText } });
  }
  if (requests.length === 0) return;
  await withGoogleRetry("docs", "documents.batchUpdate", () =>
    docs.documents.batchUpdate({ documentId: id, requestBody: { requests } })
  );
}

/** Drive modifiedTime of the doc (null when Drive returns none). */
export async function getDocModifiedTime(id: string): Promise<Date | null> {
  const file = await getFile(id);
  return file.modifiedTime ? new Date(file.modifiedTime) : null;
}
