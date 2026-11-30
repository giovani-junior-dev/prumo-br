"use client";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const brl = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v).replace(/ /g, " ");
const compact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (a >= 1_000) return `${(v / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
};
const axis = { fontSize: 10.5, fill: "#64748b" };
/** Rótulo do eixo X em até duas linhas (quebra no primeiro espaço). */
function WrapTick(props: { x?: number; y?: number; payload?: { value: string } }) {
  const { x = 0, y = 0, payload } = props;
  const v = String(payload?.value ?? "");
  const i = v.indexOf(" ");
  const lines = i > 0 ? [v.slice(0, i), v.slice(i + 1)] : [v];
  return (
    <text x={x} y={y + 10} textAnchor="middle" fontSize={10.5} fill="#64748b">
      {lines.map((l, k) => (
        <tspan key={k} x={x} dy={k === 0 ? 0 : 12}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

const tooltipStyle = { fontSize: 12, borderRadius: 6, borderColor: "#e2e8f0" };

/** Barras por faixa de vencimento: vencido em grafite, a vencer em verde-água claro. */
export function AgingBars({ data, height = 190 }: { data: { label: string; vencido: number; aVencer: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef2f6" />
        <XAxis dataKey="label" tick={<WrapTick />} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} interval={0} height={34} />
        <YAxis tick={axis} tickFormatter={compact} tickLine={false} axisLine={false} width={58} />
        <Tooltip formatter={(v: number) => brl(v)} contentStyle={tooltipStyle} cursor={{ fill: "#f1f5f9" }} />
        <Bar dataKey="vencido" name="Vencido" stackId="a" fill="#334155" radius={[0, 0, 0, 0]} />
        <Bar dataKey="aVencer" name="A vencer" stackId="a" fill="#7dd3c0" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function CashInOut({ data, height = 200 }: { data: { mes: string; entradas: number; saidas: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: -8, bottom: 0 }} barGap={2}>
        <CartesianGrid vertical={false} stroke="#eef2f6" />
        <XAxis dataKey="mes" tick={axis} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} />
        <YAxis tick={axis} tickFormatter={compact} tickLine={false} axisLine={false} width={58} />
        <Tooltip formatter={(v: number) => brl(v)} contentStyle={tooltipStyle} cursor={{ fill: "#f1f5f9" }} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
        <Bar dataKey="entradas" name="Entradas" fill="#1f9c81" radius={[3, 3, 0, 0]} />
        <Bar dataKey="saidas" name="Saídas" fill="#94a3b8" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function TwoBars({ data, height = 200 }: { data: { nome: string; valor: number }[]; height?: number }) {
  const colors = ["#147e69", "#ade4d6", "#64748b"];
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef2f6" />
        <XAxis dataKey="nome" tick={axis} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} />
        <YAxis tick={axis} tickFormatter={compact} tickLine={false} axisLine={false} width={58} />
        <Tooltip formatter={(v: number) => brl(v)} contentStyle={tooltipStyle} cursor={{ fill: "#f1f5f9" }} />
        <Bar dataKey="valor" name="Valor" radius={[3, 3, 0, 0]} maxBarSize={110}>
          {data.map((_, i) => (
            <Cell key={i} fill={colors[i % colors.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function SimpleBars({ data, height = 160, color = "#1f9c81" }: { data: { label: string; valor: number }[]; height?: number; color?: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef2f6" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} />
        <YAxis tick={axis} tickFormatter={compact} tickLine={false} axisLine={false} width={58} />
        <Tooltip formatter={(v: number) => brl(v)} contentStyle={tooltipStyle} cursor={{ fill: "#f1f5f9" }} />
        <Bar dataKey="valor" name="Valor" fill={color} radius={[3, 3, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function BalanceArea({ data, height = 90 }: { data: { dia: string; saldo: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 6, right: 6, left: 6, bottom: 0 }}>
        <defs>
          <linearGradient id="saldoFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1f9c81" stopOpacity={0.35} />
            <stop offset="100%" stopColor="#1f9c81" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <XAxis dataKey="dia" tick={axis} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} interval="preserveStartEnd" minTickGap={40} />
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <Tooltip formatter={(v: number) => brl(v)} contentStyle={tooltipStyle} />
        <Area type="stepAfter" dataKey="saldo" name="Saldo" stroke="#147e69" strokeWidth={1.5} fill="url(#saldoFill)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function ProjectionLine({ data, height = 230 }: { data: { dia: string; saldo: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eef2f6" />
        <XAxis dataKey="dia" tick={axis} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} interval="preserveStartEnd" minTickGap={30} />
        <YAxis tick={axis} tickFormatter={compact} tickLine={false} axisLine={false} width={52} />
        <Tooltip formatter={(v: number) => brl(v)} contentStyle={tooltipStyle} />
        <Line type="monotone" dataKey="saldo" name="Saldo projetado" stroke="#1f9c81" strokeWidth={2.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
