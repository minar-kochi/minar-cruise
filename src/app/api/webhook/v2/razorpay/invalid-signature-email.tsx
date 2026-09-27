import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import * as React from "react";

/**
 * Sent when webhook signature verification fails repeatedly.
 *
 * Deliberately carries NO request content — not the body, not the signature,
 * not the headers. Everything about a failed-verification request is
 * attacker-controlled, and this lands in the owner's inbox as HTML. The count is
 * the only thing worth saying, and the only thing safe to say.
 */
export function invalidSignatureEmailTemplate({
  countInWindow,
  windowMinutes,
}: {
  countInWindow: number;
  windowMinutes: number;
}) {
  return (
    <Html>
      <Head />
      <Preview>Razorpay webhook signatures are failing — bookings may be stopping</Preview>
      <Body style={{ fontFamily: "sans-serif", backgroundColor: "#f6f6f6" }}>
        <Container style={{ padding: "24px", backgroundColor: "#ffffff" }}>
          <Heading style={{ color: "#b91c1c", fontSize: "20px" }}>
            Razorpay webhook signature verification is failing
          </Heading>

          <Text>
            <strong>{countInWindow}</strong> webhook deliveries failed signature
            verification in the last {windowMinutes} minutes on this server
            instance.
          </Text>

          <Hr />

          <Section>
            <Text style={{ fontWeight: 700 }}>What this most likely means</Text>
            <Text>
              The <code>RAZORPAY_WEBHOOK_SECRET</code> on this deployment no
              longer matches the secret configured on the webhook in the Razorpay
              dashboard — usually because one of the two was rotated.
            </Text>
            <Text>
              While this is happening, <strong>paid orders are not becoming
              bookings.</strong> The endpoint answers 200 to every delivery
              (a bad signature can never become good, so retrying is pointless),
              which means Razorpay will not redeliver them later.
            </Text>
          </Section>

          <Hr />

          <Section>
            <Text style={{ fontWeight: 700 }}>What to do</Text>
            <Text>
              1. Compare the webhook secret in the Razorpay dashboard against
              this deployment&apos;s <code>RAZORPAY_WEBHOOK_SECRET</code>.
            </Text>
            <Text>
              2. Once they match, find the affected payments in the Razorpay
              dashboard and reconcile them by hand — they will not arrive again
              on their own.
            </Text>
            <Text>
              3. If the secret is correct, this is unauthenticated traffic
              hitting the endpoint and can be ignored.
            </Text>
          </Section>

          <Hr />

          <Text style={{ color: "#6b7280", fontSize: "12px" }}>
            Counted per server instance and reset on restart, so the real figure
            may be higher. Rate-limited to at most one of these emails per hour.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
