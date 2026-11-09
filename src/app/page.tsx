import { redirect } from "next/navigation";

/**
 * Root page — redirects to the admin dashboard.
 * The (admin) route group layout checks for an active session and
 * redirects to /login if absent.
 */
export default function RootPage() {
  redirect("/dashboard");
}
