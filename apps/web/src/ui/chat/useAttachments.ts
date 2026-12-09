import { useEffect, useState, type ClipboardEvent, type DragEvent } from 'react';
import { AttachmentError, MAX_ATTACHMENTS, readAttachment } from '../../attachments';
import type { Attachment } from '../../chat/types';
import { toast } from '../Toasts';

/** A pasted screenshot comes as "image.png": named for when it was pasted, so several can be told apart. */
function named(file: File): File {
  if (!/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file;
  const at = new Date();
  const stamp = `${at.getHours().toString().padStart(2, '0')}.${at.getMinutes().toString().padStart(2, '0')}.${at.getSeconds().toString().padStart(2, '0')}`;
  return new File([file], `Pasted image ${stamp}.${file.name.split('.').pop()!.toLowerCase()}`, { type: file.type });
}

/** Files attached to the message being written, by picking, dragging or pasting. They are read on this device. */
export function useAttachments({ enabled, vision, resetKey }: { enabled: boolean; vision: boolean; resetKey: unknown }) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => setAttachments([]), [resetKey]);

  async function attach(files: FileList | File[]) {
    if (!enabled) return;
    for (const file of Array.from(files)) {
      if (attachments.length >= MAX_ATTACHMENTS) return void toast(`You can attach up to ${MAX_ATTACHMENTS} files at a time.`);
      try {
        const attachment = await readAttachment(file, { images: vision });
        setAttachments(list => (list.length >= MAX_ATTACHMENTS ? list : [...list, attachment]));
      } catch (error) {
        toast(error instanceof AttachmentError ? error.message : `Couldn’t read ${file.name}.`);
      }
    }
  }

  const dropTarget = {
    onDragOver: (event: DragEvent) => {
      if (enabled) {
        event.preventDefault();
        setDragging(true);
      }
    },
    onDragLeave: () => setDragging(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDragging(false);
      if (event.dataTransfer.files.length) void attach(event.dataTransfer.files);
    },
  };

  /** A screenshot or file pasted into the message box is attached; pasted words go in as words. */
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files);
    if (!enabled || !pasted.length) return;
    event.preventDefault();
    void attach(pasted.map(named));
  };

  return {
    attachments,
    dragging,
    attach,
    dropTarget,
    onPaste,
    remove: (id: string) => setAttachments(list => list.filter(item => item.id !== id)),
    clear: () => setAttachments([]),
    /** Files given back (a queued message returned to the box): beside any there already, within the limit. */
    restore: (items: Attachment[]) => setAttachments(list => [...list, ...items.filter(item => !list.some(own => own.id === item.id))].slice(0, MAX_ATTACHMENTS)),
  };
}
