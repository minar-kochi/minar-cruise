"use client";
import Image from "next/image";

import { Input } from "@/components/ui/input";
import { useForm } from "react-hook-form";
import {
  AdminLoginValidator,
  TAdminLoginValidator,
} from "@/lib/validators/adminLoginValidator";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";

import { loginAction } from "@/app/Actions/login";
import { useState, useTransition } from "react";
import { FormError, FormField, SubmitButton } from "@/components/admin/ui";
import { ShipIcon } from "lucide-react";

export default function LoginComponent() {
  const { register, handleSubmit, reset, formState } =
    useForm<TAdminLoginValidator>({
      resolver: zodResolver(AdminLoginValidator),
    });
  const [isPending, startTransition] = useTransition();
  // Mirrors the toast so the reason stays on screen while retyping.
  const [failure, setFailure] = useState<string | null>(null);

  const handleLogin = async (formData: TAdminLoginValidator) => {
    setFailure(null);
    try {
      startTransition(() => {
        loginAction(formData)
          .then((data) => {
            if (data && "error" in data) {
              let error = data.error;
              if (!error) {
                error = "Email or password is incorrect.";
              }
              toast.error(error);
              setFailure(error);
            }
            if (data?.success) {
              reset();
              toast.success(data.success);
            }
          })
          .catch((err) => {
            console.log(err);
            toast.error("Email or password is incorrect.");
            setFailure("Email or password is incorrect.");
          });
      });
    } catch (error) {
      toast.error("Email or password is incorrect.");
      setFailure("Email or password is incorrect.");
    }
  };
  const { errors } = formState;
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-4 py-6 sm:px-8">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-8 place-items-center rounded-md bg-primary text-primary-foreground">
            <ShipIcon className="size-4" aria-hidden />
          </span>
          Minar Cruise admin
        </div>

        <main className="flex flex-1 items-center">
          <div className="w-full max-w-sm py-8">
            <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Use your admin email and password.
            </p>

            <form
              onSubmit={handleSubmit(handleLogin)}
              className="mt-6 space-y-4"
            >
              <FormField
                id="email"
                label="Email"
                error={errors.email?.message}
              >
                <Input
                  type="text"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  {...register("email")}
                />
              </FormField>
              <FormField
                id="password"
                label="Password"
                error={errors.password?.message}
              >
                <Input
                  type="password"
                  autoComplete="current-password"
                  {...register("password")}
                  required
                />
              </FormField>
              <FormError>{failure}</FormError>
              <SubmitButton
                className="w-full"
                pending={isPending}
                pendingLabel="Signing in"
              >
                Sign in
              </SubmitButton>
            </form>
          </div>
        </main>
      </div>
      <div className="relative hidden bg-muted lg:block">
        <Image
          src="/assets/minar-boat-dark.jpeg"
          alt=""
          fill
          sizes="55vw"
          priority
          className="object-cover"
        />
      </div>
    </div>
  );
}
