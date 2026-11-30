import { Skeleton } from "@/components/ui/misc";

export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Carregando">
      <div className="border-b bg-white">
        <div className="mx-auto max-w-[1500px] px-6 py-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-2 h-6 w-64" />
        </div>
      </div>
      <div className="mx-auto grid max-w-[1500px] gap-4 px-6 py-5 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card p-5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-3 h-7 w-24" />
            <Skeleton className="mt-6 h-24 w-full" />
          </div>
        ))}
        <div className="card col-span-full space-y-3 p-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
