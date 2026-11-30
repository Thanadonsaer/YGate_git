"use client";

import * as React from "react";
import { Dialog as PrimeDialog } from "primereact/dialog";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";
import { t } from "../../lib/i18n";

type DialogContextValue = { onOpenChange?: (open: boolean) => void };
const DialogContext = React.createContext<DialogContextValue>({});

function Dialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return <DialogContext.Provider value={{ onOpenChange }}>{children}</DialogContext.Provider>;
}

function DialogContent({
  className,
  children,
  showClose = true,
}: {
  className?: string;
  children: React.ReactNode;
  showClose?: boolean;
}) {
  const { onOpenChange } = React.useContext(DialogContext);
  return (
    <PrimeDialog
      visible
      modal
      unstyled
      closable={false}
      onHide={() => onOpenChange?.(false)}
      pt={{
        root: { className: cn("relative w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto rounded-[var(--radius-lg)] border border-line bg-surface shadow-[var(--shadow-lg)]", className) },
        mask: { className: "fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4" },
      }}
    >
      {children}
      {showClose && (
        <button
          type="button"
          onClick={() => onOpenChange?.(false)}
          className="absolute right-4 top-4 rounded-[var(--radius-sm)] p-1.5 text-ink-soft transition hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          aria-label={t("ปิด")}
          title={t("ปิด")}
        >
          <X size={18} />
        </button>
      )}
    </PrimeDialog>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex items-center justify-between gap-4 border-b border-line px-5 py-4", className)} {...props} />;
}

function DialogTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 className={cn("font-display text-xl font-semibold text-ink", className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("text-xs font-semibold uppercase text-ink-soft", className)} {...props} />;
}

function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("p-5", className)} {...props} />;
}

export { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody };
