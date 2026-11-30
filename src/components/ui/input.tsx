import * as React from "react";
import { cn } from "@/lib/utils";
import { limiteDoCampo } from "@/lib/limites";

const base =
  "flex w-full rounded-md border border-input bg-white text-[13px] shadow-sm transition-colors placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:border-brand-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70";

// Spec 14 (R40): campo de texto com `name` leva o maxLength do limite do servidor para esse campo.
const COM_TEXTO = new Set(["text", "email", "tel", "url", "search", "password"]);
const maxLengthDo = (name: string | undefined, type = "text") => (name && COM_TEXTO.has(type) ? limiteDoCampo(name).limite : undefined);

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(base, "h-8 px-2.5", className)} maxLength={maxLengthDo(props.name, props.type)} {...props} />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(base, "min-h-[64px] px-2.5 py-1.5", className)} maxLength={maxLengthDo(props.name)} {...props} />
));
Textarea.displayName = "Textarea";

const chevron =
  "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")]";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select ref={ref} className={cn(base, chevron, "h-8 appearance-none bg-[length:12px] bg-[right_8px_center] bg-no-repeat pl-2.5 pr-7", className)} {...props}>
    {children}
  </select>
));
Select.displayName = "Select";

export function Field({ label, children, className, hint }: { label: string; children: React.ReactNode; className?: string; hint?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}
