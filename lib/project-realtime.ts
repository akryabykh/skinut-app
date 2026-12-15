import type { SupabaseClient } from "@supabase/supabase-js";
export type ConnectionState = "connecting" | "live" | "offline" | "error";
/** An opaque channel carries only invalidations, never financial state. */
export function subscribeToProject(
  client: Pick<SupabaseClient, "channel" | "removeChannel">,
  token: string,
  refresh: () => void,
  status: (value: ConnectionState) => void,
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const queue = () => {
    if (stopped || timer) return;
    timer = setTimeout(() => { timer = undefined; if (!stopped) refresh(); }, 80);
  };
  status("connecting");
  const channel = client.channel(`project:${token}`)
    .on("broadcast", { event: "changed" }, queue)
    .subscribe(value => {
      if (stopped) return;
      if (value === "SUBSCRIBED") { status("live"); queue(); }
      else if (value === "CHANNEL_ERROR" || value === "TIMED_OUT" || value === "CLOSED") status("error");
    });
  return () => { stopped = true; clearTimeout(timer); void client.removeChannel(channel).catch(() => {}); };
}
