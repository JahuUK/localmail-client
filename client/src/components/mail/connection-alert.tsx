import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { WifiOff } from "lucide-react";
import { networkMayHaveChanged, onRecovery, probeConnection, setConnection, useConnection } from "@/lib/connection";

const PROBE_MS = 5000;

/** Says when the page has lost LocalMail, keeps trying, and loads everything again once it is back. */
export function ConnectionAlert() {
  const connection = useConnection();
  const queryClient = useQueryClient();

  useEffect(() => onRecovery(() => { queryClient.invalidateQueries(); }), [queryClient]);

  useEffect(() => {
    const check = () => { if (!document.hidden) networkMayHaveChanged(); };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, []);

  useEffect(() => {
    if (connection === "ok") return;
    const timer = setInterval(() => { if (!document.hidden) void probeConnection(); }, PROBE_MS);
    return () => clearInterval(timer);
  }, [connection]);

  if (connection === "ok") return null;
  const isSignedOut = connection === "signed-out";

  const act = () => {
    if (!isSignedOut) { window.location.reload(); return; }
    // The app shows the sign-in page once it hears that nobody is signed in
    setConnection("ok");
    queryClient.invalidateQueries();
  };

  return (
    <div role="alert" className="flex items-start gap-3 px-4 py-2.5 bg-[#fce8e6] border-b border-[#f5c6c2] text-sm" data-testid="connection-alert">
      <WifiOff className="h-5 w-5 flex-shrink-0 text-[#c5221f]" />
      <div className="flex-1 min-w-0 md:flex md:items-center md:gap-4">
        <div className="flex-1 min-w-0">
          <div className="font-medium text-[#202124]">{isSignedOut ? "You have been signed out" : "Can't reach LocalMail"}</div>
          <div className="text-xs text-[#3c4043] mt-0.5">
            {isSignedOut
              ? "Copy anything you were writing, then sign in again."
              : "The mail on screen may be out of date. Trying again every few seconds. If this stays, check that this device is on the right VPN or Tailscale, and that LocalMail is running."}
          </div>
        </div>
        <button onClick={act} className="mt-2 md:mt-0 h-9 md:h-7 px-3 rounded-full text-xs font-medium border border-[#c5221f] text-[#c5221f] hover:bg-[#c5221f]/10" data-testid="button-connection">
          {isSignedOut ? "Sign in" : "Reload page"}
        </button>
      </div>
    </div>
  );
}
