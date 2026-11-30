"use client";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Barras de contagem (ex.: ações por dia no painel de auditoria). */
export function ContagemPorDia({ data, height = 180 }: { data: { dia: string; n: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef2f6" />
        <XAxis dataKey="dia" tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} width={40} />
        <Tooltip formatter={(v: number) => [`${v} ação(ões)`, "Total"]} contentStyle={{ fontSize: 12, borderRadius: 6 }} cursor={{ fill: "#f1f5f9" }} />
        <Bar dataKey="n" name="Ações" fill="#1f9c81" radius={[3, 3, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}
