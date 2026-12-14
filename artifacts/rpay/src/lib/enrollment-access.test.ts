import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EnrollmentApiError, resolveEnrollmentViewState } from "./enrollment-access.ts";

describe("enrollment-access", () => {
  it("classifies HTTP 403 as forbidden instead of 0 enrollments", () => {
    const state = resolveEnrollmentViewState({
      isLoading: false,
      isError: true,
      error: new EnrollmentApiError("Super Admin access required", 403),
      total: undefined,
      filteredCount: 0,
    });
    assert.equal(state.kind, "forbidden");
    assert.match(state.message, /Super Admin/i);
  });

  it("classifies 500/network errors as error instead of empty list", () => {
    const state = resolveEnrollmentViewState({
      isLoading: false,
      isError: true,
      error: new EnrollmentApiError("Internal Server Error", 500),
      total: undefined,
      filteredCount: 0,
    });
    assert.equal(state.kind, "error");
    assert.equal(state.message, "Internal Server Error");
  });

  it("classifies valid empty response as empty and populated response as ready", () => {
    const empty = resolveEnrollmentViewState({
      isLoading: false,
      isError: false,
      error: null,
      total: 0,
      filteredCount: 0,
    });
    assert.equal(empty.kind, "empty");

    const ready = resolveEnrollmentViewState({
      isLoading: false,
      isError: false,
      error: null,
      total: 4,
      filteredCount: 4,
    });
    assert.equal(ready.kind, "ready");
    if (ready.kind === "ready") assert.equal(ready.total, 4);
  });
});
