import { describe, it, expect } from "vitest";
import { extractFileId, webViewLinkFor } from "@/lib/google/drive";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456";

describe("extractFileId", () => {
  it.each([
    [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, ID],
    [`https://docs.google.com/document/d/${ID}/edit`, ID],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, ID],
    [`https://drive.google.com/open?id=${ID}`, ID],
    [`https://drive.google.com/drive/u/0/folders/${ID}`, ID],
    [`https://drive.google.com/drive/folders/${ID}?usp=drive_link`, ID],
    [ID, ID],
    [`  ${ID}  `, ID],
    ["1-aB_cD-eF_gH-iJ_kL-mN", "1-aB_cD-eF_gH-iJ_kL-mN"],
  ])("extracts from %s", (input, expected) => {
    expect(extractFileId(input)).toBe(expected);
  });

  it("returns null for empty, short or non-ID input", () => {
    expect(extractFileId("")).toBeNull();
    expect(extractFileId("   ")).toBeNull();
    expect(extractFileId("short-id")).toBeNull();
    expect(extractFileId("https://example.com/nothing-here")).toBeNull();
    expect(extractFileId("has spaces inside the token value")).toBeNull();
  });
});

describe("webViewLinkFor", () => {
  it("builds the four link kinds", () => {
    expect(webViewLinkFor("x", "folder")).toBe("https://drive.google.com/drive/folders/x");
    expect(webViewLinkFor("x", "doc")).toBe("https://docs.google.com/document/d/x/edit");
    expect(webViewLinkFor("x", "sheet")).toBe("https://docs.google.com/spreadsheets/d/x/edit");
    expect(webViewLinkFor("x", "file")).toBe("https://drive.google.com/file/d/x/view");
  });
});
