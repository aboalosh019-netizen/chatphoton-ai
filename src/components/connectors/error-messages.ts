import type { Dictionary } from "@/config/i18n";

import type { ApiFailure } from "./github-api";

/** Maps an API failure to localized copy (never echoes server text for known codes). */
export function describeConnectorFailure(
  failure: ApiFailure,
  c: Dictionary["connectors"],
): string {
  if (failure.status === 503) return c.errorUnavailable;
  if (failure.status === 401) return c.errorSignIn;
  if (failure.status === 429) return c.errorRateLimited;
  if (failure.code === "CONNECTOR_AUTH_INVALID" && failure.status === 400) {
    return c.errorInvalidToken;
  }
  if (failure.code === "CONNECTOR_AUTH_INVALID") return c.toolAuthInvalid;
  if (failure.code === "CONNECTOR_NOT_CONNECTED") return c.toolNotConnected;
  return failure.message || c.errorGeneric;
}
