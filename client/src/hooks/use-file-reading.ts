import { useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import type { ComposeAttachment } from "@/lib/mail";

function readFile(file: File): Promise<ComposeAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, size: file.size, type: file.type, dataUrl: reader.result as string });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Reads the files someone picks for a message, which can take a while for large
 * ones or on a phone. attach answers false if a file doesn't fit the message.
 */
export function useFileReading(attach: (file: ComposeAttachment) => boolean) {
  const { toast } = useToast();
  const readingRef = useRef<Promise<unknown>>(Promise.resolve());
  const leftOutRef = useRef(0);

  const readFiles = (files: FileList | File[]) => {
    const reads = Array.from(files).map(async file => {
      let read: ComposeAttachment;
      try {
        read = await readFile(file);
      } catch {
        leftOutRef.current++;
        toast({ title: "File not attached", description: `"${file.name}" could not be read.`, variant: "destructive" });
        return;
      }
      if (!attach(read)) leftOutRef.current++;
    });
    readingRef.current = Promise.all([readingRef.current, ...reads]);
  };

  const filesRead = () => readingRef.current;

  /** Call before sending. Throws if a file turns out to be left out, so that the message doesn't go without it. */
  const filesReadyToSend = async () => {
    const before = leftOutRef.current;
    await readingRef.current;
    if (leftOutRef.current > before) throw new Error("A file could not be attached. Add it again, or send the message without it.");
  };

  return { readFiles, filesRead, filesReadyToSend };
}
