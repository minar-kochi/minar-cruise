import LoginComponent from "@/components/admin/auth/LoginComponent";
import type { Metadata } from "next";
import React from "react";

export const metadata: Metadata = { title: "Sign in" };

export default function page() {
  return <LoginComponent />;
}
