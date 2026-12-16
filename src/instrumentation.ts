import { recordFailure } from "./server/monitoring";

export function onRequestError(
  error: unknown,
  request: { path: string },
) {
  recordFailure(request.path.startsWith("/api/") ? "api" : "page", error);
}
