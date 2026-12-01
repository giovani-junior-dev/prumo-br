import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

// Inter servida pelo próprio app (baixada no build). Sem isso a fonte dependia
// de estar instalada no computador e caía em outra, às vezes serifada.
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "Prummo Financeiro", template: "%s · Prummo Financeiro" },
  description: "Gestão financeira e contábil interna",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={inter.variable}>
      <body className="font-sans">{children}</body>
    </html>
  );
}
