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
 * The alert for a webhook failure that has no curated template of its own.
 *
 * Every other alert in this directory corresponds to a case someone anticipated
 * and wrote a message for. This one is the catch-all for the failures nobody
 * anticipated — which, before the route was restructured, were exactly the
 * failures that produced no alert and no Events row update at all.
 *
 * Deliberately carries the error *description* and not the payload or the raw
 * body: the notes on a paid order contain customer PII, and an admin inbox is
 * not where that belongs. The event id is enough to find the row.
 */
export function unhandledFailureEmailTemplate({
  eventId,
  razorpayEventId,
  failedCount,
  description,
}: {
  eventId: string;
  razorpayEventId: string;
  failedCount: number;
  description: string;
}) {
  return (
    <Html>
      <Head />
      <Preview>A paid Razorpay order failed to become a booking</Preview>
      <Body style={{ fontFamily: "sans-serif", backgroundColor: "#f6f6f6" }}>
        <Container style={{ padding: "24px", backgroundColor: "#ffffff" }}>
          <Heading style={{ color: "#b91c1c", fontSize: "20px" }}>
            A webhook delivery failed for an unexpected reason
          </Heading>

          <Text>
            The customer may already have been charged. Razorpay captures
            automatically, so <strong>an order.paid event means the money is
            taken</strong> whether or not the booking was written.
          </Text>

          <Hr />

          <Section>
            <Text>
              <strong>Event row:</strong> {eventId}
            </Text>
            <Text>
              <strong>Razorpay event id:</strong> {razorpayEventId}
            </Text>
            <Text>
              <strong>Failures so far:</strong> {failedCount}
            </Text>
            <Text>
              <strong>Reason:</strong> {description}
            </Text>
          </Section>

          <Hr />

          <Section>
            <Text style={{ fontWeight: 700 }}>What happens next</Text>
            <Text>
              The event has been marked FAILED, so Razorpay will retry it and the
              retry count will climb. If it keeps failing you will get a separate
              &quot;Unprocessable Event&quot; email once it gives up — at that
              point it needs a booking created by hand, or a refund.
            </Text>
            <Text>
              This message means the failure was not one of the cases the webhook
              has a specific handler for, so it is worth looking at the server
              logs for <code>DISPATCH_FAILED</code> with this event id.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
