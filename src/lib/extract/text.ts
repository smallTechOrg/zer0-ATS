export class TextExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TextExtractionError";
  }
}

/**
 * Extract plain text from a file buffer.
 * Supports: application/pdf (pdf-parse) and .docx (mammoth).
 * Throws TextExtractionError on unsupported type or extraction failure.
 */
export async function extractText(
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  if (mimeType === "application/pdf") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfParse = require("pdf-parse");
      const data = await pdfParse(buffer);
      const text = (data.text as string).trim();
      if (!text) {
        throw new TextExtractionError(
          "PDF appears to be scanned/image-based — no text could be extracted"
        );
      }
      return text;
    } catch (error) {
      if (error instanceof TextExtractionError) throw error;
      throw new TextExtractionError(
        `PDF extraction failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  if (
    mimeType ===
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    try {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer });
      const text = result.value.trim();
      if (!text) {
        throw new TextExtractionError("DOCX file appears to have no text content");
      }
      return text;
    } catch (error) {
      if (error instanceof TextExtractionError) throw error;
      throw new TextExtractionError(
        `DOCX extraction failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  throw new TextExtractionError(
    `Unsupported file type: ${mimeType}. Only PDF and DOCX are supported.`
  );
}
