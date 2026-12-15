const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Narrow allowlist; never redirect to arbitrary URL/host or an encoded path. */
export function safeNextPath(value: unknown, fallback = "/app/projects"): string {
  if (typeof value !== "string") return fallback;
  if (["/app/projects", "/account", "/auth/reset-password"].includes(value)) return value;
  if (new RegExp(`^/p/${uuid}$`, "i").test(value) || new RegExp(`^/app\\?project=${uuid}$`, "i").test(value)) return value;
  return fallback;
}
export function authLink(path: string, next?: string) {
  return next ? `${path}?next=${encodeURIComponent(safeNextPath(next))}` : path;
}
