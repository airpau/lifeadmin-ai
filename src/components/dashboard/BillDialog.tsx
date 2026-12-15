'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export default function BillDialog({ title, saving, onDismiss, children }: {
  title: string;
  saving: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="bill-dialog-title"
      onCancel={event => {
        event.preventDefault();
        if (!saving) onDismiss();
      }}
      className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-2xl bg-white p-4 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 sm:p-7"
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 id="bill-dialog-title" className="text-xl font-bold">{title}</h2>
        <button type="button" aria-label="Close subscription form" onClick={onDismiss} disabled={saving}
          className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50">
          <X size={20} aria-hidden />
        </button>
      </div>
      {children}
    </dialog>
  );
}
