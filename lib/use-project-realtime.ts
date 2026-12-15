"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getProjectSnapshot } from "@/app/app/projects/live-actions";
import { subscribeToProject, type ConnectionState } from "@/lib/project-realtime";
import type { ProjectSnapshot } from "@/lib/project-data";
export function useProjectRealtime(request: { id?: string; token?: string }, initial: ProjectSnapshot | undefined,
  receive: (snapshot: ProjectSnapshot | null) => void) {
  const [liveToken, setLiveToken] = useState(initial?.live_token);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const receiveRef = useRef(receive); receiveRef.current = receive;
  const requestRef = useRef(request); requestRef.current = request;
  const joined = useRef(false);
  const fetching = useRef(false), again = useRef(false), mounted = useRef(true);
  const refresh = useCallback(async () => {
    if (!mounted.current || (!requestRef.current.id && !requestRef.current.token)) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) { setConnection("offline"); return; }
    if (fetching.current) { again.current = true; return; }
    fetching.current = true;
    try {
      const data = await getProjectSnapshot(requestRef.current);
      if (!mounted.current) return;
      if (data) setLiveToken(data.live_token);
      setConnection(joined.current ? "live" : "connecting");
      receiveRef.current(data);
    } catch { if (mounted.current) setConnection("error"); }
    finally {
      fetching.current = false;
      if (again.current && mounted.current) { again.current = false; void refresh(); }
    }
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!liveToken) return;
    const supabase = createSupabaseBrowserClient();
    const stop = subscribeToProject(supabase, liveToken, () => { void refresh(); }, value => { joined.current = value === "live"; setConnection(value); });
    const online = () => { void refresh(); };
    const offline = () => setConnection("offline");
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    return () => { stop(); window.removeEventListener("online", online); window.removeEventListener("offline", offline); document.removeEventListener("visibilitychange", visible); };
  }, [liveToken, refresh]);
  return { connection, refresh };
}
