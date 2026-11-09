/**
 * Replaces {{variable_name}} placeholders in a template string with values.
 * Unknown variables are left as-is.
 */
export function renderTemplate(
  template: string,
  vars: Record<string, string>
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? (vars[key] ?? match) : match;
  });
}

/**
 * Apply renderTemplate to both subject and body of an email template.
 */
export function renderEmailTemplate(
  template: { subject: string; body: string },
  vars: Record<string, string>
): { subject: string; body: string } {
  return {
    subject: renderTemplate(template.subject, vars),
    body: renderTemplate(template.body, vars),
  };
}
