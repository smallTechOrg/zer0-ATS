import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MessageSquare } from "lucide-react";
import type { FormAnswer } from "@/types/prisma-json";

interface FormQuestion {
  id: string;
  text: string;
  order: number;
}

interface FormResponseEntry {
  id: string;
  submittedAt: Date | string;
  answers: string; // JSON-serialised FormAnswer[]
  form: {
    title: string;
    questions: FormQuestion[];
  };
}

interface FormResponsesProps {
  responses: FormResponseEntry[];
}

export function FormResponses({ responses }: FormResponsesProps) {
  if (responses.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <MessageSquare className="h-4 w-4" />
            Screening Answers
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            No form responses yet. The candidate will receive a link to complete the screening form.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {responses.map((response) => {
        let answers: FormAnswer[] = [];
        try {
          answers = JSON.parse(response.answers) as FormAnswer[];
        } catch {
          // ignore parse errors
        }

        // Build a map from questionId to question text
        const questionMap = new Map(
          response.form.questions.map((q) => [q.id, q])
        );

        return (
          <Card key={response.id}>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <MessageSquare className="h-4 w-4" />
                {response.form.title}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Submitted: {new Date(response.submittedAt).toLocaleString()}
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {answers.length === 0 ? (
                <p className="text-sm text-muted-foreground">No answers recorded.</p>
              ) : (
                answers.map((answer) => {
                  const question = questionMap.get(answer.questionId);
                  return (
                    <div key={answer.questionId} className="space-y-1">
                      <p className="text-sm font-medium text-muted-foreground">
                        {question?.text ?? `Question (${answer.questionId})`}
                      </p>
                      <p className="text-sm whitespace-pre-wrap bg-muted/50 rounded-md p-3">
                        {answer.answer || <span className="text-muted-foreground italic">No answer</span>}
                      </p>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
