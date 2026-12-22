"use client";

import { whatsappNumber } from "@/constants/contact/whatsapp";
import { FloatingWhatsApp } from "react-floating-whatsapp";

export default function WhatsappButton() {
  if (!whatsappNumber) return null;

  return (
    <div className="relative">
      <FloatingWhatsApp
        className="z-[60]"
        phoneNumber={whatsappNumber}
        accountName="Minar Cruise Cochin"
        avatar="/assets/whatsapplogo.png"
        buttonClassName="absolute mb-14"
      />
    </div>
  );
}

// md:left-[30px] left-[10px]
