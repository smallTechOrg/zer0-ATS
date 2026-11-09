import { describe, it, expect } from "vitest";
import { renderTemplate, renderEmailTemplate } from "@/lib/email/render-template";

describe("renderTemplate", () => {
  it("replaces a single variable", () => {
    expect(renderTemplate("Hello {{name}}!", { name: "Alice" })).toBe("Hello Alice!");
  });

  it("replaces multiple variables", () => {
    const result = renderTemplate("{{greeting}} {{name}}, your role is {{role}}.", {
      greeting: "Hi",
      name: "Bob",
      role: "Engineer",
    });
    expect(result).toBe("Hi Bob, your role is Engineer.");
  });

  it("leaves unknown variables as-is", () => {
    const result = renderTemplate("Hello {{name}}, ref: {{unknown_var}}", { name: "Carol" });
    expect(result).toBe("Hello Carol, ref: {{unknown_var}}");
  });

  it("replaces the same variable multiple times", () => {
    const result = renderTemplate("{{x}} + {{x}} = double {{x}}", { x: "foo" });
    expect(result).toBe("foo + foo = double foo");
  });

  it("handles empty vars object", () => {
    const result = renderTemplate("Static string", {});
    expect(result).toBe("Static string");
  });

  it("handles template with no variables", () => {
    const result = renderTemplate("No vars here", { name: "Dave" });
    expect(result).toBe("No vars here");
  });

  it("handles an empty string template", () => {
    expect(renderTemplate("", { name: "Eve" })).toBe("");
  });

  it("handles variable with value containing special chars", () => {
    const result = renderTemplate("Link: {{url}}", { url: "https://example.com/apply?token=abc&x=1" });
    expect(result).toBe("Link: https://example.com/apply?token=abc&x=1");
  });
});

describe("renderEmailTemplate", () => {
  it("renders both subject and body", () => {
    const template = {
      subject: "Apply for {{role_title}}",
      body: "<p>Hi {{candidate_name}}, click {{form_link}}</p>",
    };
    const vars = {
      role_title: "Engineer",
      candidate_name: "Alice",
      form_link: "https://example.com/apply/tok123",
    };
    const result = renderEmailTemplate(template, vars);
    expect(result.subject).toBe("Apply for Engineer");
    expect(result.body).toBe("<p>Hi Alice, click https://example.com/apply/tok123</p>");
  });

  it("leaves unknown vars in subject and body", () => {
    const template = {
      subject: "Hi {{name}} — ref {{unknown}}",
      body: "<p>{{unknown_body}}</p>",
    };
    const result = renderEmailTemplate(template, { name: "Bob" });
    expect(result.subject).toBe("Hi Bob — ref {{unknown}}");
    expect(result.body).toBe("<p>{{unknown_body}}</p>");
  });
});
