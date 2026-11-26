import "./globals.css";

import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Glimpse · 想不起名字的东西，帮你找回来",
  description: "只记得零碎印象的游戏、电影、书、软件或网站？Glimpse 把记忆拆成线索，上网找证据、逐条核对，告诉你最可能是什么、凭什么。",
  icons: {
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%231c1b19'/%3E%3Ctext x='32' y='43' font-size='34' font-weight='700' text-anchor='middle' fill='%23f7f6f3' font-family='Arial'%3EG%3C/text%3E%3C/svg%3E",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f3" },
    { media: "(prefers-color-scheme: dark)", color: "#111113" },
  ],
};

// Set the theme class before paint so dark-mode users don't see a light flash.
const themeScript = `try{var t=localStorage.getItem("glimpse.theme");t=t?JSON.parse(t):null;if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
