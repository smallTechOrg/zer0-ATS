import { notFound } from "next/navigation";
import { FormViewer } from "@/components/forms/form-viewer";

interface PageProps {
  params: Promise<{ token: string }>;
}

interface FormQuestion {
  id: string;
  text: string;
  required: boolean;
  order: number;
}

interface FormData {
  formTitle: string;
  formDescription: string | null;
  questions: FormQuestion[];
  candidateName: string;
  jobTitle: string;
}

export default async function PublicFormPage({ params }: PageProps) {
  const { token } = await params;

  // Fetch form data server-side from our own API
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3100";
  let formData: FormData | null = null;
  let alreadySubmitted = false;

  try {
    const res = await fetch(`${baseUrl}/api/submit/${token}`, {
      cache: "no-store",
    });

    if (res.status === 404) {
      notFound();
    }

    if (res.status === 409) {
      alreadySubmitted = true;
    } else if (res.ok) {
      const json = await res.json();
      formData = json.data as FormData;
    } else {
      notFound();
    }
  } catch {
    notFound();
  }

  if (alreadySubmitted) {
    return (
      <div className="min-h-screen bg-muted/30 flex items-center justify-center p-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold">Already Submitted</h1>
          <p className="text-muted-foreground">
            You have already submitted your screening form answers. We will be in touch soon.
          </p>
        </div>
      </div>
    );
  }

  if (!formData) {
    notFound();
  }

  return (
    <div className="min-h-screen bg-muted/30 py-12 px-4">
      <FormViewer
        token={token}
        formTitle={formData.formTitle}
        formDescription={formData.formDescription}
        questions={formData.questions}
        candidateName={formData.candidateName}
        jobTitle={formData.jobTitle}
      />
    </div>
  );
}
