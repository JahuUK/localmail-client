import { useState } from "react";
import { FoldersSettings } from "@/components/settings/folders-settings";
import { LabelsSettings } from "@/components/settings/labels-settings";
import { PILL, SettingsPage } from "@/components/settings/shared";

export function OrganisePanel() {
  const [show, setShow] = useState<"folders" | "labels">("folders");
  return (
    <SettingsPage title="Folders & labels" subtitle="Your own ways to sort and mark your mail">
      <div className="flex gap-3">
        <button onClick={() => setShow("folders")} className={PILL(show === "folders")} aria-pressed={show === "folders"} data-testid="button-show-folders">Folders</button>
        <button onClick={() => setShow("labels")} className={PILL(show === "labels")} aria-pressed={show === "labels"} data-testid="button-show-labels">Labels</button>
      </div>
      {show === "folders" ? <FoldersSettings /> : <LabelsSettings />}
    </SettingsPage>
  );
}
