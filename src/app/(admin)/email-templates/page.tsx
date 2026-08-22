import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function EmailTemplatesPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Email Templates</h1>
        <p className="text-muted-foreground text-sm mt-1">Manage your email templates.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Coming in Phase 2</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            The email template editor — with rich text editing and variable placeholders for
            Application Received and Shortlist emails — will be available in Phase 2.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
