import Footer from "@/components/footer/Footer";
import Navbar from "@/components/navbar/Navbar";
import WhatsappButton from "@/components/whatsapp/WhatsappButton";
import GoogleRecaptchaWrappers from "@/context/ReCaptchaWrapper";
import GoogleAnalyticsWrapper from "@/context/services/GoogleAnalytics";
import Providers from "@/context/TrpcProvider";
import { cn } from "@/lib/utils";
import InitialClientStateDispatcher from "@/wrapper/client/initial-client-state-dispatcher";
import { SpeedInsights } from "@vercel/speed-insights/next";
import type { Metadata } from "next";
import { Manrope as FontSans } from "next/font/google";
import Script from "next/script";
import { Toaster } from "react-hot-toast";
import "./globals.css";
import { constructMetadata } from "@/lib/helpers/constructMetadata";
import { redirect } from "next/navigation";
// import Footer from "@/components/footer/Footer";

const fontSans = FontSans({
  subsets: ["latin"],
  variable: "--font-sans",
});

export async function generateMetadata(): Promise<Metadata> {
  return await constructMetadata({});
}

/**
 * No `modal` slot here.
 *
 * This layout used to declare `modal: React.ReactNode` and render it, but there
 * is no `@modal` directory under `src/app/(user)/` — the parallel route it named
 * does not exist. Next therefore never passed the prop (it rendered as
 * `undefined`, harmlessly), while the generated `LayoutProps` check in
 * `.next/types/app/(user)/layout.ts` failed against the extra required prop and
 * kept `pnpm type-check` permanently red. A type-check that is always red is a
 * type-check nobody reads.
 *
 * The parallel-route pattern is alive and well next door — `admin/booking/@modal`
 * and `admin/blog/@modal` both have real slots and real intercepting routes. If
 * the public site ever wants one, add the directory and put the prop back.
 *
 * `#modal-root` below stays: it is the portal target for
 * `src/components/custom/CustomModal.tsx`, which the exclusive-package enquiry
 * card renders on a public page. It has nothing to do with parallel routes.
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  if (
    process.env.NEXT_PUBLIC_MAINTENANCE &&
    process.env.NEXT_PUBLIC_MAINTENANCE === "1"
  ) {
    redirect("/maintenance");
  }

  return (
    <html lang="en">
      <body
        className={cn(
          "min-h-screen bg-background font-sans antialiased",
          fontSans.variable,
        )}
      >
        <GoogleRecaptchaWrappers>
          <InitialClientStateDispatcher>
            <Providers>
              <Toaster />
              <div id="modal-root" />
              <Navbar />
              <div className="">{children}</div>
              <WhatsappButton />
              <Footer />
            </Providers>
          </InitialClientStateDispatcher>
        </GoogleRecaptchaWrappers>
        <GoogleAnalyticsWrapper />
        <SpeedInsights />
      </body>
      <Script async defer src="https://checkout.razorpay.com/v1/checkout.js" />
    </html>
  );
}
