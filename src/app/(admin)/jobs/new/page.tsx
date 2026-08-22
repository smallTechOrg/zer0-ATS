import { JobForm } from "@/components/jobs/job-form";

export default function NewJobPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Create New Job</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Add a new position to start receiving applications.
        </p>
      </div>
      <JobForm />
    </div>
  );
}
