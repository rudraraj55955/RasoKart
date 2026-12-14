export class EnrollmentApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "EnrollmentApiError";
    this.status = status;
  }
}

export type EnrollmentViewState =
  | { kind: "loading" }
  | { kind: "forbidden"; message: string }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "ready"; total: number };

/**
 * Classifies the Enrollment Review screen state so HTTP 403 (Access Denied for
 * non-Super Admins) and API failures are never misrepresented as "0 enrollments".
 */
export function resolveEnrollmentViewState(input: {
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  total?: number;
  filteredCount: number;
}): EnrollmentViewState {
  if (input.isLoading) return { kind: "loading" };

  if (input.isError) {
    const err = input.error as { status?: number; message?: string } | null | undefined;
    const status = typeof err?.status === "number" ? err.status : 0;
    const rawMsg = typeof err?.message === "string" ? err.message.trim() : "";

    if (status === 403 || /\bsuper\s*admin\b|\bforbidden\b|\baccess\s*denied\b/i.test(rawMsg)) {
      return {
        kind: "forbidden",
        message:
          rawMsg ||
          "Enrollment Review is restricted to Super Admins. Please contact a Super Admin if you need access.",
      };
    }

    return {
      kind: "error",
      message: rawMsg || "Failed to load merchant enrollments. Please try again.",
    };
  }

  if (input.filteredCount === 0) {
    return { kind: "empty" };
  }

  return { kind: "ready", total: input.total ?? input.filteredCount };
}
