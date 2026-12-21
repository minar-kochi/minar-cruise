import { NextSSRPlugin } from "@uploadthing/react/next-ssr-plugin";
import { Inter as FontSans } from "next/font/google";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import Providers from "@/context/TrpcProvider";
import InitialStateDispatcher from "@/wrapper/admin/Schedule/initial-state-dispatcher";
import { Suspense } from "react";
import { Toaster } from "react-hot-toast";
import { extractRouterConfig } from "uploadthing/server";
import { ourFileRouter } from "@/app/api/uploadthing/core";
import TailwindBreakpointViewer from "@/components/TailwindBreakPointCss";
import ScheduleBarWrapper from "@/container/admin/schedule/ScheduleBarWrapper";
import { isProd } from "@/lib/utils";
import { auth } from "@/auth/auth";
import { redirect } from "next/navigation";
import { Metadata } from "next";
import Header from "@/components/admin/navigationLayout/Header";
import { AppSidebar } from "@/components/admin/navigationLayout/app-sidebar";

const fontSans = FontSans({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: {
    default: "Minar Cruise admin",
    template: "%s | Minar Cruise admin",
  },
};
export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await auth();
  if (!session?.user) {
    redirect("/api/auth/signin");
  }
  return (
    <InitialStateDispatcher>
      <Providers>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset>
            <Header />
            <Toaster />
            <NextSSRPlugin routerConfig={extractRouterConfig(ourFileRouter)} />
            {/* Page gutter, 12/16/20px (ui/layout.tsx). AdminPage adds the
                top padding and the max width, never more side padding. */}
            <div className="flex-1 px-3 sm:px-4 lg:px-5">{children}</div>
            {!isProd ? <TailwindBreakpointViewer /> : null}
            <ScheduleBarWrapper />
          </SidebarInset>
        </SidebarProvider>
      </Providers>{" "}
    </InitialStateDispatcher>
  );
}
