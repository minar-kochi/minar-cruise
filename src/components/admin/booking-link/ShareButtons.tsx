"use client";

import { Button } from "@/components/ui/button";
import { whatsAppNumber } from "@/lib/helpers/contactLinks";
import { Mail, MessageCircle, MessageSquare, Share2 } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Plain links, no SDKs: every target here is a URL scheme the OS resolves.
 * When a prefill phone exists the WhatsApp/SMS links address that number
 * directly, which turns sharing into a single tap; a line under the buttons
 * says so, so the operator knows where the message is going before tapping.
 */
export function ShareButtons({
  url,
  message,
  subject,
  phone,
  email,
  labelledBy,
}: {
  url: string;
  message: string;
  subject: string;
  phone?: string | null;
  email?: string | null;
  /** id of the visible label for the group ("Send by"). */
  labelledBy?: string;
}) {
  // navigator.share is absent on most desktop browsers; only offer it when real.
  const [canNativeShare, setCanNativeShare] = useState(false);
  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && !!navigator.share);
  }, []);

  const body = `${message}\n\n${url}`;
  const encodedBody = encodeURIComponent(body);

  // wa.me wants a bare country-code-prefixed number.
  const waNumber = whatsAppNumber(phone);
  const waTarget = waNumber ? `https://wa.me/${waNumber}` : "https://wa.me/";

  const recipients = [
    phone ? `WhatsApp and SMS open a chat with ${phone}` : null,
    email ? `email is addressed to ${email}` : null,
  ].filter(Boolean);
  const hint = recipients.length
    ? `${recipients.join("; ")}.`.replace(/^./, (c) => c.toUpperCase())
    : "No contact was given, so you pick the recipient in the app.";

  return (
    <div>
      <div
        role="group"
        aria-labelledby={labelledBy}
        aria-describedby="share-recipient-hint"
        className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
      >
        <Button asChild variant="outline" className="justify-start gap-2">
          <a
            href={`${waTarget}?text=${encodedBody}`}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle className="size-4" aria-hidden />
            WhatsApp
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>

        {/* `?&body=` is the form that works on both iOS and Android. */}
        <Button asChild variant="outline" className="justify-start gap-2">
          <a href={`sms:${phone ?? ""}?&body=${encodedBody}`}>
            <MessageSquare className="size-4" aria-hidden />
            SMS
          </a>
        </Button>

        <Button asChild variant="outline" className="justify-start gap-2">
          <a
            href={`mailto:${email ?? ""}?subject=${encodeURIComponent(subject)}&body=${encodedBody}`}
          >
            <Mail className="size-4" aria-hidden />
            Email
          </a>
        </Button>

        {canNativeShare ? (
          <Button
            type="button"
            variant="outline"
            className="justify-start gap-2"
            onClick={() =>
              navigator.share({ title: subject, text: message, url }).catch(() => {
                /* user dismissed the sheet */
              })
            }
          >
            <Share2 className="size-4" aria-hidden />
            More
          </Button>
        ) : null}
      </div>
      <p
        id="share-recipient-hint"
        className="mt-1.5 break-words text-[0.8125rem] leading-5 text-muted-foreground"
      >
        {hint}
      </p>
    </div>
  );
}
