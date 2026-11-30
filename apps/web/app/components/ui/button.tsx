"use client";

import { Button as PrimeButton, type ButtonProps as PrimeButtonProps } from "primereact/button";
import { cn } from "../../lib/cn";

// Genesis buttons: primary (orange, dark text - one per section), secondary
// (outlined), ghost/text (no chrome), danger (red), icon. Sizes 32/38/44px.
type Variant = "primary" | "secondary" | "ghost" | "danger" | "icon" | "text" | "bare";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] text-sm font-medium transition duration-200 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:shadow-[var(--ring)] focus-visible:outline-1 focus-visible:outline-brand-press";

const variantClass: Record<Variant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-hover hover:shadow-[var(--shadow-glow)] active:bg-brand-press active:text-white",
  secondary: "border border-line bg-surface text-ink hover:border-[var(--neutral)] hover:bg-canvas active:border-brand-press active:text-brand-press",
  ghost: "text-ink-soft hover:bg-[var(--neutral-tint)] hover:text-ink",
  danger: "border border-[#fecaca] bg-surface text-[var(--danger-ink)] hover:bg-[var(--danger-tint)]",
  icon: "text-ink-soft hover:bg-[var(--neutral-tint)] hover:text-ink",
  text: "text-brand-press hover:underline",
  // No skin at all -- for buttons whose look already lives in globals.css.
  bare: "",
};

const sizeClass: Record<Size, string> = { sm: "h-8 px-3", md: "h-[38px] px-4", lg: "h-11 px-6 text-[15px]" };
const iconSizeClass: Record<Size, string> = { sm: "h-8 w-8", md: "h-[38px] w-[38px]", lg: "h-11 w-11" };

type Props = Omit<PrimeButtonProps, "variant" | "size"> & {
  variant?: Variant;
  size?: Size;
  /** @deprecated use size="sm" */
  compact?: boolean;
  /** Red styling; on primary/secondary it switches to the danger variant. */
  danger?: boolean;
  iconOnly?: boolean;
};

export function Button(props: Props) {
  const { variant = "primary", size, compact, danger, iconOnly, className, ...rest } = props;
  const v: Variant = danger && (variant === "primary" || variant === "secondary") ? "danger" : variant;
  const s: Size = size ?? (compact ? "sm" : "md");
  const square = iconOnly || v === "icon";
  return (
    <PrimeButton
      unstyled
      data-variant={v}
      className={cn(
        v !== "bare" && base,
        variantClass[v],
        v !== "bare" && v !== "text" && (square ? iconSizeClass[s] : sizeClass[s]),
        square && "p-0",
        danger && v === "icon" && "text-[var(--danger-ink)] hover:bg-[var(--danger-tint)] hover:text-[var(--danger-ink)]",
        className,
      )}
      {...rest}
    />
  );
}
