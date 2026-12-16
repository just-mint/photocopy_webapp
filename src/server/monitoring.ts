type Area = "orders" | "cleanup" | "health" | "api" | "page" | "render";

// Only emit closed categories. Request paths, payloads and error messages
// may contain customer data, so they never cross this boundary.
export function recordFailure(area: Area, error?: unknown) {
  const category = error instanceof TypeError ? "type"
    : error instanceof RangeError ? "range"
    : error instanceof SyntaxError ? "syntax"
    : "unexpected";
  console.error(JSON.stringify({
    event: "shop.failure", area, category, at: new Date().toISOString(),
  }));
}
