import { cn } from "@/lib/utils";

export function Table({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className="relative w-full overflow-x-auto">
      <table className={cn("w-full border-collapse text-[13px]", className)}>{children}</table>
    </div>
  );
}
export function THead({ children }: { children: React.ReactNode }) {
  return <thead className="border-b bg-slate-50/80">{children}</thead>;
}
export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody className="divide-y divide-slate-100">{children}</tbody>;
}
export function TR({ className, children }: { className?: string; children: React.ReactNode }) {
  return <tr className={cn("hover:bg-slate-50/70", className)}>{children}</tr>;
}
export function TH({ className, children, right }: { className?: string; children?: React.ReactNode; right?: boolean }) {
  return <th className={cn("th", right && "text-right", className)}>{children}</th>;
}
export function TD({ className, children, right, colSpan }: { className?: string; children?: React.ReactNode; right?: boolean; colSpan?: number }) {
  return (
    <td colSpan={colSpan} className={cn("td", right && "num", className)}>
      {children}
    </td>
  );
}
