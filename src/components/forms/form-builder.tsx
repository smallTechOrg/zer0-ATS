"use client";

import { useState, useCallback } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { QuestionEditor } from "@/components/forms/question-editor";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Pencil, Trash2, Plus } from "lucide-react";

interface FormQuestion {
  id: string;
  text: string;
  required: boolean;
  order: number;
}

interface SortableQuestionProps {
  question: FormQuestion;
  formId: string;
  onEdit: (q: FormQuestion) => void;
  onDelete: (q: FormQuestion) => void;
}

function SortableQuestion({ question, onEdit, onDelete }: SortableQuestionProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: question.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-start gap-3 border rounded-md p-3 bg-background"
    >
      <button
        {...attributes}
        {...listeners}
        className="mt-1 text-muted-foreground cursor-grab active:cursor-grabbing"
        aria-label="Drag to reorder"
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{question.text}</p>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-xs text-muted-foreground">#{question.order}</span>
          {question.required && (
            <Badge variant="secondary" className="text-xs">Required</Badge>
          )}
        </div>
      </div>
      <div className="flex gap-1 shrink-0">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onEdit(question)}
          aria-label="Edit question"
        >
          <Pencil className="h-3 w-3" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onDelete(question)}
          aria-label="Delete question"
          className="text-destructive hover:text-destructive"
        >
          <Trash2 className="h-3 w-3" />
        </Button>
      </div>
    </div>
  );
}

interface FormBuilderProps {
  formId: string;
  initialQuestions: FormQuestion[];
}

export function FormBuilder({ formId, initialQuestions }: FormBuilderProps) {
  const [questions, setQuestions] = useState<FormQuestion[]>(initialQuestions);
  const [editingQuestion, setEditingQuestion] = useState<FormQuestion | null>(null);
  const [addingNew, setAddingNew] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = questions.findIndex((q) => q.id === active.id);
    const newIndex = questions.findIndex((q) => q.id === over.id);
    const reordered = arrayMove(questions, oldIndex, newIndex).map((q, i) => ({
      ...q,
      order: i + 1,
    }));
    setQuestions(reordered);

    // Persist new orders
    try {
      await Promise.all(
        reordered.map((q) =>
          fetch(`/api/forms/${formId}/questions/${q.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ order: q.order }),
          })
        )
      );
    } catch {
      toast.error("Failed to save order");
    }
  }

  const refreshQuestions = useCallback(async () => {
    try {
      const res = await fetch(`/api/forms/${formId}/questions`);
      const json = await res.json();
      if (res.ok) {
        setQuestions(json.data as FormQuestion[]);
      }
    } catch {
      // ignore
    }
  }, [formId]);

  async function handleDelete(question: FormQuestion) {
    if (!confirm(`Delete question: "${question.text}"?`)) return;
    try {
      const res = await fetch(`/api/forms/${formId}/questions/${question.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = await res.json();
        toast.error(json.error?.message ?? "Delete failed");
        return;
      }
      toast.success("Question deleted");
      await refreshQuestions();
    } catch {
      toast.error("An unexpected error occurred");
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">Questions ({questions.length})</CardTitle>
          <Button
            size="sm"
            onClick={() => { setAddingNew(true); setEditingQuestion(null); }}
            disabled={addingNew}
          >
            <Plus className="h-4 w-4 mr-1" />
            Add Question
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {addingNew && (
          <QuestionEditor
            formId={formId}
            onSaved={async () => {
              setAddingNew(false);
              await refreshQuestions();
            }}
            onCancel={() => setAddingNew(false)}
          />
        )}

        {questions.length === 0 && !addingNew ? (
          <p className="text-sm text-muted-foreground text-center py-6">
            No questions yet. Click "Add Question" to get started.
          </p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={questions.map((q) => q.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2">
                {questions.map((question) =>
                  editingQuestion?.id === question.id ? (
                    <QuestionEditor
                      key={question.id}
                      formId={formId}
                      question={question}
                      onSaved={async () => {
                        setEditingQuestion(null);
                        await refreshQuestions();
                      }}
                      onCancel={() => setEditingQuestion(null)}
                    />
                  ) : (
                    <SortableQuestion
                      key={question.id}
                      question={question}
                      formId={formId}
                      onEdit={(q) => { setEditingQuestion(q); setAddingNew(false); }}
                      onDelete={handleDelete}
                    />
                  )
                )}
              </div>
            </SortableContext>
          </DndContext>
        )}

        <p className="text-xs text-muted-foreground mt-2">
          Drag questions to reorder. Candidates will answer these in the public screening form.
        </p>
      </CardContent>
    </Card>
  );
}
