"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface FormQuestion {
  id: string;
  text: string;
  required: boolean;
  order: number;
}

interface FormViewerProps {
  token: string;
  formTitle: string;
  formDescription: string | null;
  questions: FormQuestion[];
  candidateName: string;
  jobTitle: string;
}

export function FormViewer({
  token,
  formTitle,
  formDescription,
  questions,
  candidateName,
  jobTitle,
}: FormViewerProps) {
  const [answers, setAnswers] = useState<Record<string, string>>(
    Object.fromEntries(questions.map((q) => [q.id, ""]))
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  function setAnswer(questionId: string, value: string) {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Validate required fields
    const missingRequired = questions
      .filter((q) => q.required && !answers[q.id]?.trim())
      .map((q) => q.text);

    if (missingRequired.length > 0) {
      toast.error(`Please answer all required questions: ${missingRequired[0]}`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/submit/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: questions.map((q) => ({
            questionId: q.id,
            answer: answers[q.id] ?? "",
          })),
        }),
      });

      const json = await res.json();

      if (!res.ok) {
        if (res.status === 409) {
          toast.error("You have already submitted this form.");
          setSubmitted(true);
          return;
        }
        toast.error(json.error?.message ?? "Submission failed");
        return;
      }

      setSubmitted(true);
      toast.success("Your answers have been submitted. Thank you!");
    } catch {
      toast.error("An unexpected error occurred. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <Card className="max-w-2xl mx-auto">
        <CardContent className="py-12 text-center space-y-4">
          <div className="text-4xl">Thank you!</div>
          <h2 className="text-xl font-semibold">Your responses have been submitted.</h2>
          <p className="text-muted-foreground">
            We will review your application for <strong>{jobTitle}</strong> and be in touch soon.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{formTitle}</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Applying for: <strong>{jobTitle}</strong>
        </p>
        <p className="text-muted-foreground text-sm">Candidate: {candidateName}</p>
        {formDescription && (
          <p className="text-sm mt-3">{formDescription}</p>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {questions.map((question, index) => (
          <Card key={question.id}>
            <CardContent className="pt-4 space-y-2">
              <div className="flex items-start gap-2">
                <Label
                  htmlFor={`q-${question.id}`}
                  className="text-sm font-medium leading-normal flex-1"
                >
                  {index + 1}. {question.text}
                </Label>
                {question.required && (
                  <Badge variant="secondary" className="text-xs shrink-0">Required</Badge>
                )}
              </div>
              <Textarea
                id={`q-${question.id}`}
                value={answers[question.id] ?? ""}
                onChange={(e) => setAnswer(question.id, e.target.value)}
                placeholder="Your answer..."
                rows={4}
                required={question.required}
              />
            </CardContent>
          </Card>
        ))}

        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? "Submitting..." : "Submit Answers"}
        </Button>
      </form>
    </div>
  );
}
