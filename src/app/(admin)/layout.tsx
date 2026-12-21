import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Inter as FontSans, Inter } from "next/font/google";
import { cn } from "@/lib/utils";
import NextAuthProvider from "@/providers/auth/NextAuthProvider";
import { auth } from "@/auth/auth";
import { Toaster } from "react-hot-toast";
import { ThemeProvider } from "@/providers/theme-provider";
// import { Toaster } from "@/components/ui/toaster";

const fontSans = FontSans({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: {
    default: "Minar Cruise admin",
    template: "%s | Minar Cruise admin",
  },
  description: "Operations admin for Minar Cruise: sailings, bookings, payment links and site settings.",
};
/**
 * `viewport-fit=cover` so env(safe-area-inset-*) is non-zero on notched
 * phones: the schedule's floating Add departure button and every bottom
 * sheet pad themselves clear of the home indicator with it. Admin only: the
 * public root layout (src/app/(user)) is a separate root and is untouched.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};
export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await auth();
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={cn(
          "min-h-screen bg-background font-sans antialiased",
          fontSans.variable,
        )}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <Toaster />
          <NextAuthProvider session={session}>{children}</NextAuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
