import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImageOff, Loader2 } from "lucide-react";
import type { Email } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

/** Says why an email's pictures are not showing, and offers to load them. Shown only when there is something to say. */
export function PicturesNotice({ email }: { email: Email }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { saving = false, missing = 0, total = 0 } = email.pictures || {};

  const { data: progress } = useQuery<{ saving: boolean }>({
    queryKey: [`/api/emails/${email.id}/pictures`],
    enabled: saving,
    refetchInterval: 1500,
    gcTime: 0,
  });
  const finished = saving && progress?.saving === false;
  useEffect(() => {
    if (finished) queryClient.invalidateQueries({ queryKey: [`/api/emails/${email.id}`] });
  }, [finished, email.id, queryClient]);

  const load = useMutation({
    mutationFn: () => apiRequest("POST", `/api/emails/${email.id}/pictures`),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: [`/api/emails/${email.id}/pictures`] });
      await queryClient.invalidateQueries({ queryKey: [`/api/emails/${email.id}`] });
    },
    onError: (err: Error) => toast({ title: "Could not load the pictures", description: err.message, variant: "destructive" }),
  });

  if (!saving && missing === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4 px-3 py-2 rounded-lg bg-[#f1f3f4] text-[#3c4043] text-xs no-print" data-testid={`notice-pictures-${email.id}`}>
      {saving ? (
        <><Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin" />Saving the pictures in this email…</>
      ) : (
        <>
          <ImageOff className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="flex-1 min-w-[180px]">
            {missing === total ? "The pictures in this email aren't saved." : `${missing} of ${total} pictures in this email aren't saved.`}
            {" "}Loading them now can tell the sender that you opened it.
          </span>
          <button
            type="button"
            onClick={() => load.mutate()}
            disabled={load.isPending}
            className="font-medium text-[#1a73e8] hover:underline disabled:opacity-50"
            data-testid={`button-load-pictures-${email.id}`}
          >
            Load pictures
          </button>
        </>
      )}
    </div>
  );
}
