import { cn } from "@/lib/utils";
import { CardMenu } from "./menus";

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <section className={cn("card", className)}>{children}</section>;
}

export function CardHeader({
  title,
  subtitle,
  actions,
  menu,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  menu?: { label: string; href: string }[];
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-3 px-5 pt-4", className)}>
      <h2 className="min-w-0 text-[15px] font-semibold text-slate-800">
        {title}
        {subtitle && <span className="font-normal text-slate-500"> · {subtitle}</span>}
      </h2>
      <div className="flex items-center gap-2">
        {actions}
        {menu && <CardMenu items={menu} />}
      </div>
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("px-5 py-4", className)}>{children}</div>;
}

export function CardFooter({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("mt-auto flex flex-wrap items-center gap-2 border-t px-5 py-3", className)}>{children}</div>;
}
