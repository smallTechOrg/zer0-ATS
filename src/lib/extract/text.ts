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
      // pdf-parse v2 exposes a PDFParse class (the v1 default-function API is gone).
      const { PDFParse } = require("pdf-parse") as {
        PDFParse: new (opts: { data: Buffer }) => {
          getText(): Promise<{ text: string }>;
          destroy(): Promise<void>;
        };
      };
      const parser = new PDFParse({ data: buffer });
      let data: { text: string };
      try {
        data = await parser.getText();
      } finally {
        await parser.destroy().catch(() => undefined);
      }
      const text = (data.text ?? "").trim();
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
