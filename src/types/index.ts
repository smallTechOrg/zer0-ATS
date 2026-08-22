/**
 * Re-export all public types used across the application.
 */

export type {
  ExperienceEntry,
  EducationEntry,
  FormAnswer,
  JobStatus,
  PipelineStage,
  EducationLevel,
  EmailType,
  EmailStatus,
} from "./prisma-json";

export type ApiSuccess<T> = { data: T };
export type ApiError = {
  error: { code: string; message: string; details?: unknown };
};
