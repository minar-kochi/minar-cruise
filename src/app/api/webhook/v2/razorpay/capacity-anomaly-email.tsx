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
import type { ScheduleAssessment } from "./capacity-guard";

/**
 * Sent when a paid booking lands on a sailing that is full, or on a slot an
 * admin closed while the customer was in the Razorpay modal.
 *
 * The booking has already been written and the card already charged, so this is
 * not an error report — it is a work item. Everything in it is chosen so
 * whoever opens it can act without going to the database first: which sailing,
 * how many seats over, and who to call.
 */
export function capacityAnomalyEmailTemplate({
  assessment,
  scheduleId,
  bookingId,
  packageTitle,
  scheduledDate,
  customerName,
  customerEmail,
  customerContact,
  razorpayEventId,
}: {
  assessment: ScheduleAssessment;
  scheduleId: string;
  bookingId: string;
  packageTitle: string;
  scheduledDate: string;
  customerName: string;
  customerEmail: string;
  customerContact: string;
  razorpayEventId: string;
}) {
  const oversold = assessment.anomalies.includes("OVERSOLD");
  const closedSlot = assessment.anomalies.includes("SLOT_NOT_BOOKABLE");
  const unparseable = assessment.anomalies.includes("UNPARSEABLE_SEAT_COUNT");

  return (
    <Html>
      <Head />
      <Preview>
        A paid booking exceeded capacity — action needed before this sailing
      </Preview>
      <Body style={{ fontFamily: "sans-serif", backgroundColor: "#f6f6f6" }}>
        <Container style={{ padding: "24px", backgroundColor: "#ffffff" }}>
          <Heading style={{ color: "#b91c1c", fontSize: "20px" }}>
            A paid booking needs attention
          </Heading>

          <Text>
            The booking below was written because the customer had already been
            charged — Razorpay captures automatically, so refusing it would have
            meant a paid customer with no ticket and a refund to issue. It does,
            however, need a human.
          </Text>

          <Hr />

          <Section>
            {oversold && (
              <Text>
                <strong>The sailing is oversold.</strong> It now holds{" "}
                {assessment.seatsAfter} passengers against a capacity of{" "}
                {assessment.maxBoatSeat} — <strong>{assessment.overBy} over</strong>.
                This booking accounted for {assessment.seatsRequested} of them.
              </Text>
            )}
            {closedSlot && (
              <Text>
                <strong>The slot is not open for booking.</strong> Its status is{" "}
                {assessment.slotStatus}, so it was closed at some point after the
                customer placed the order.
              </Text>
            )}
            {unparseable && (
              <Text>
                <strong>One of the passenger counts could not be read</strong>{" "}
                from the payment metadata, so the seat total above may be wrong.
                Check the booking by hand.
              </Text>
            )}
          </Section>

          <Hr />

          <Section>
            <Text style={{ fontWeight: 700 }}>The booking</Text>
            <Text>
              <strong>Package:</strong> {packageTitle}
            </Text>
            <Text>
              <strong>Date:</strong> {scheduledDate}
            </Text>
            <Text>
              <strong>Seats in this booking:</strong> {assessment.seatsRequested}
            </Text>
            <Text>
              <strong>Booking id:</strong> {bookingId}
            </Text>
            <Text>
              <strong>Schedule id:</strong> {scheduleId}
            </Text>
            <Text>
              <strong>Razorpay event:</strong> {razorpayEventId}
            </Text>
          </Section>

          <Hr />

          <Section>
            <Text style={{ fontWeight: 700 }}>The customer</Text>
            <Text>{customerName}</Text>
            <Text>{customerEmail}</Text>
            <Text>{customerContact}</Text>
          </Section>

          <Hr />

          <Section>
            <Text style={{ fontWeight: 700 }}>What to do</Text>
            <Text>
              Decide whether the extra passengers can be carried. If not, phone
              the customer and either move them to another sailing or refund
              them from the Razorpay dashboard — they currently believe they are
              booked, because they are.
            </Text>
          </Section>

          <Text style={{ color: "#6b7280", fontSize: "12px" }}>
            Recorded on the Events row too. To find every affected booking:
            <code> SELECT * FROM &quot;Events&quot; WHERE &quot;description&quot; LIKE &apos;[OVERSOLD]%&apos;</code>
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
