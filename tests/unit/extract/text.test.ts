import { describe, it, expect } from "vitest";
import { extractText, TextExtractionError } from "@/lib/extract/text";
import path from "path";
import fs from "fs";

const FIXTURES_DIR = path.join(__dirname, "fixtures");

describe("extractText", () => {
  it("throws TextExtractionError for unsupported MIME type", async () => {
    const buffer = Buffer.from("test content");
    await expect(extractText(buffer, "image/png")).rejects.toThrow(TextExtractionError);
  });

  it("throws TextExtractionError with helpful message for unsupported type", async () => {
    const buffer = Buffer.from("test content");
    await expect(extractText(buffer, "text/csv")).rejects.toThrow(
      "Unsupported file type"
    );
  });

  it("throws TextExtractionError for PDF with no extractable text", async () => {
    // Empty/invalid PDF content
    const emptyBuffer = Buffer.from("");
    await expect(extractText(emptyBuffer, "application/pdf")).rejects.toThrow(
      TextExtractionError
    );
  });

  it("extracts text from a simple DOCX buffer", async () => {
    // Create a minimal valid DOCX buffer using a fixture if it exists,
    // otherwise skip this test
    const fixturePath = path.join(FIXTURES_DIR, "sample.docx");
    if (!fs.existsSync(fixturePath)) {
      // Skip test when fixture not available
      return;
    }
    const buffer = fs.readFileSync(fixturePath);
    const text = await extractText(
      buffer,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(typeof text).toBe("string");
    expect(text.length).toBeGreaterThan(0);
  });

  it("handles PDF extraction error gracefully", async () => {
    const invalidPdfBuffer = Buffer.from("not a pdf");
    await expect(
      extractText(invalidPdfBuffer, "application/pdf")
    ).rejects.toThrow(TextExtractionError);
  });
});
