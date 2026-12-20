import { useState, useEffect, useRef } from "react";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRequestMerchantOtp, useVerifyMerchantOtp, UserRole } from "@workspace/api-client-react";
import { saveAuthAndRedirect } from "@/lib/auth";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { toast } from "sonner";
import { AuthLayout } from "@/components/layout/auth-layout";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { OtpCodeInput } from "@/components/ui/otp-code-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Eye, EyeOff, Mail } from "lucide-react";
import { RateLimitBanner } from "@/components/ui/rate-limit-banner";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { useSocialProviders } from "@/hooks/useSocialProviders";

const RESEND_COOLDOWN_SECONDS = 60;

function extractRateLimitSeconds(headers: Headers): number {
  const h = headers.get("RateLimit-Reset") ?? headers.get("ratelimit-reset");
  const s = h ? parseInt(h, 10) : 60;
  return Number.isFinite(s) && s > 0 ? s : 60;
}

function apiBase(): string {
  const base = (import.meta as any)?.env?.BASE_URL ?? "/";
  return `${base}api`.replace(/\/+/g, "/").replace(/\/$/, "");
}

// ---------- Password tab ----------

const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
  rememberMe: z.boolean().optional(),
});
type LoginFormValues = z.infer<typeof loginSchema>;

function PasswordLoginTab({
  onRateLimited,
  onSigningIn,
  onForgot,
  onSwitchToEmailOtp,
}: {
  onRateLimited: (s: number) => void;
  onSigningIn: () => void;
  onForgot: () => void;
  onSwitchToEmailOtp: (prefillEmail?: string) => void;
}) {
  const [isPending, setIsPending] = useState(false);
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const queryClient = useQueryClient();

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", rememberMe: false },
  });

  const onSubmit = async (data: LoginFormValues) => {
    setIsPending(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: data.email.trim().toLowerCase(),
          password: data.password,
        }),
      });

      if (res.status === 429) {
        const seconds = extractRateLimitSeconds(res.headers);
        setRateLimitSeconds(seconds);
        onRateLimited(seconds);
        return;
      }

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const msg = (body as Record<string, unknown>)["error"] as string
          ?? (body as Record<string, unknown>)["message"] as string
          ?? "Invalid credentials";
        toast.error(msg);
        return;
      }

      const body = (await res.json()) as Record<string, unknown>;
      const userObj = (body["user"] as Record<string, unknown> | undefined) ?? body;
      const role = typeof userObj["role"] === "string" ? userObj["role"] : "";
      const merchantType = typeof userObj["merchantType"] === "string" ? userObj["merchantType"] : "";
      const token = typeof body["token"] === "string" ? body["token"] : "";

      if (!token) { toast.error("Login failed. Please try again."); return; }

      if (!(role === "merchant" && merchantType === "PAYOUT_ONLY")) {
        toast.error("This portal is for Payout merchants only. Please use the regular merchant login.");
        return;
      }

      toast.success("Welcome to your Payout Portal.");
      onSigningIn();
      queryClient.clear();
      saveAuthAndRedirect(token, { ...userObj, role, merchantType }, "/payout-merchant/dashboard");
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      {rateLimitSeconds !== null && (
        <RateLimitBanner
          retryAfterSeconds={rateLimitSeconds}
          message="Too many login attempts. Please wait before trying again."
          onDismiss={() => { setRateLimitSeconds(null); form.reset(); }}
        />
      )}
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    autoComplete="email"
                    autoCorrect="off"
                    autoCapitalize="none"
                    placeholder="merchant@example.com"
                    disabled={rateLimitSeconds !== null}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center justify-between">
                  <FormLabel>Password</FormLabel>
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline"
                    onClick={onForgot}
                  >
                    Forgot password?
                  </button>
                </div>
                <FormControl>
                  <div className="relative">
                    <Input
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="••••••••"
                      disabled={rateLimitSeconds !== null}
                      className="pr-10"
                      {...field}
                    />
                    <button
                      type="button"
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                      onClick={() => setShowPassword((s) => !s)}
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="rememberMe"
            render={({ field }) => (
              <FormItem className="flex items-center gap-2 space-y-0">
                <FormControl>
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={rateLimitSeconds !== null}
                  />
                </FormControl>
                <FormLabel className="text-sm font-normal cursor-pointer">Remember me</FormLabel>
              </FormItem>
            )}
          />
          <div className="space-y-3">
            <Button type="submit" className="w-full" disabled={isPending || rateLimitSeconds !== null}>
              {isPending ? "Signing in…" : "Sign in"}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full gap-2"
              disabled={rateLimitSeconds !== null}
              onClick={() => onSwitchToEmailOtp(form.getValues("email").trim())}
            >
              <Mail className="h-4 w-4" />
              Login with Email ID (OTP)
            </Button>
          </div>
        </form>
      </Form>
    </>
  );
}

// ---------- OTP tab ----------

const otpIdentifierSchema = z.object({
  identifier: z.string().min(3, "Enter your email or mobile number"),
});
type OtpIdentifierValues = z.infer<typeof otpIdentifierSchema>;

const otpCodeSchema = z.object({
  otp: z.string().length(6, "Enter the 6-digit code"),
});
type OtpCodeValues = z.infer<typeof otpCodeSchema>;

function OtpLoginTab({
  onRateLimited,
  onSigningIn,
  initialIdentifier,
}: {
  onRateLimited: (s: number) => void;
  onSigningIn: () => void;
  initialIdentifier?: string;
}) {
  const [stage, setStage] = useState<"identifier" | "otp">("identifier");
  const [identifier, setIdentifier] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [resending, setResending] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sendInFlightRef = useRef(false);
  const queryClient = useQueryClient();

  const identifierForm = useForm<OtpIdentifierValues>({
    resolver: zodResolver(otpIdentifierSchema),
    defaultValues: { identifier: initialIdentifier ?? "" },
  });
  const otpForm = useForm<OtpCodeValues>({
    resolver: zodResolver(otpCodeSchema),
    defaultValues: { otp: "" },
  });

  useEffect(() => {
    if (initialIdentifier && stage === "identifier") {
      identifierForm.setValue("identifier", initialIdentifier);
    }
  }, [initialIdentifier, stage]);

  const requestOtp = useRequestMerchantOtp();
  const verifyOtp = useVerifyMerchantOtp();

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current); }, []);

  const startCooldown = () => {
    setResendIn(RESEND_COOLDOWN_SECONDS);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setResendIn((s) => {
        if (s <= 1) { if (timerRef.current) clearInterval(timerRef.current); return 0; }
        return s - 1;
      });
    }, 1000);
  };

  const sendOtp = (data: OtpIdentifierValues) => {
    if (sendInFlightRef.current) return;
    sendInFlightRef.current = true;
    requestOtp.mutate(
      { data: { identifier: data.identifier } },
      {
        onSuccess: () => {
          setIdentifier(data.identifier);
          setStage("otp");
          otpForm.reset();
          startCooldown();
          toast.success("If an account matches that email or mobile number, a login code has been sent.");
        },
        onError: (err) => {
          const e = err as unknown as Record<string, unknown>;
          if ((e["status"] as number) === 429) {
            const headers = e["headers"] as Headers | undefined;
            onRateLimited(headers ? extractRateLimitSeconds(headers) : 60);
            return;
          }
          toast.error("We couldn't send a login code right now. Please try again.");
        },
        onSettled: () => {
          sendInFlightRef.current = false;
        },
      }
    );
  };

  const resend = async () => {
    if (resendIn > 0 || resending) return;
    setResending(true);
    try {
      const r = await fetch(`${apiBase()}/auth/merchant/otp/resend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.status === 429) {
        toast.error((data as any)?.error ?? "Maximum resend limit reached. Please start a new login.");
        return;
      }
      if (!r.ok) {
        toast.error((data as any)?.error ?? "We couldn't send a new code right now. Please try again.");
        return;
      }
      otpForm.reset();
      startCooldown();
      toast.success("A new code has been sent.");
    } catch {
      toast.error("We couldn't send a new code right now. Please try again.");
    } finally {
      setResending(false);
    }
  };

  const changeIdentifier = () => {
    const previousIdentifier = identifier;
    setStage("identifier");
    setIdentifier("");
    setResendIn(0);
    otpForm.reset();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (previousIdentifier) {
      void fetch(`${apiBase()}/auth/merchant/otp/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: previousIdentifier }),
      }).catch(() => {
        // The local state is reset regardless; cancellation is defense in
        // depth and must not block entering a different identifier.
      });
    }
  };

  const onVerify = (data: OtpCodeValues) => {
    verifyOtp.mutate(
      { data: { identifier, otp: data.otp } },
      {
        onSuccess: (res) => {
          const userRecord = res.user as unknown as Record<string, unknown>;
          if (res.user.role !== UserRole.merchant) {
            toast.error("This account is not authorised for the Payout Merchant Portal.");
            return;
          }
          const merchantType = (userRecord["merchantType"] as string) || "";
          if (merchantType !== "PAYOUT_ONLY") {
            toast.error("This portal is for Payout merchants only. Please use the regular merchant login.");
            return;
          }
          toast.success("Welcome to your Payout Portal.");
          onSigningIn();
          queryClient.clear();
          saveAuthAndRedirect(res.token, userRecord, "/payout-merchant/dashboard");
        },
        onError: (err) => {
          const e = err as unknown as Record<string, unknown>;
          if ((e["status"] as number) === 429) {
            const headers = e["headers"] as Headers | undefined;
            onRateLimited(headers ? extractRateLimitSeconds(headers) : 60);
            return;
          }
          const data = e["data"] as Record<string, unknown> | null | undefined;
          const message = (data?.["error"] as string) || (e["message"] as string) || "Invalid or expired code.";
          toast.error(message);
          otpForm.setValue("otp", "");
        },
      }
    );
  };

  if (stage === "identifier") {
    return (
      <Form {...identifierForm}>
        <form onSubmit={identifierForm.handleSubmit(sendOtp)} className="space-y-6">
          <FormField
            control={identifierForm.control}
            name="identifier"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email or mobile number</FormLabel>
                <FormControl>
                  <Input placeholder="you@company.com or +91 98765 43210" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" className="w-full" disabled={requestOtp.isPending}>
            {requestOtp.isPending ? "Sending code…" : "Send login code"}
          </Button>
        </form>
      </Form>
    );
  }

  return (
    <Form {...otpForm}>
      <form onSubmit={otpForm.handleSubmit(onVerify)} className="space-y-6">
        <p className="text-sm text-muted-foreground">
          Enter the code sent to <span className="font-medium text-foreground">{identifier}</span>. It expires in 5 minutes.
        </p>
        <FormField
          control={otpForm.control}
          name="otp"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Verification code</FormLabel>
              <FormControl>
                <OtpCodeInput
                  placeholder="------"
                  autoFocus
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="w-full" disabled={verifyOtp.isPending}>
          {verifyOtp.isPending ? "Verifying…" : "Verify & sign in"}
        </Button>
        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground transition-colors"
            onClick={changeIdentifier}
          >
            Change email/mobile
          </button>
          <button
            type="button"
            className="text-primary hover:underline disabled:text-muted-foreground disabled:no-underline disabled:cursor-not-allowed"
            disabled={resendIn > 0 || resending}
            onClick={resend}
          >
            {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
          </button>
        </div>
      </form>
    </Form>
  );
}

// ---------- Forgot password tab ----------

const forgotEmailSchema = z.object({
  email: z.string().email("Invalid email address"),
});
const forgotResetSchema = z.object({
  otp: z.string().length(6, "Enter the 6-digit code"),
  newPassword: z.string().min(8, "Password must be at least 8 characters"),
  confirmPassword: z.string().min(1, "Please confirm your password"),
}).refine((d) => d.newPassword === d.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"],
});
type ForgotEmailValues = z.infer<typeof forgotEmailSchema>;
type ForgotResetValues = z.infer<typeof forgotResetSchema>;

function ForgotPasswordTab({ onBack }: { onBack: () => void }) {
  const [stage, setStage] = useState<"email" | "reset" | "done">("email");
  const [email, setEmail] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [sending, setSending] = useState(false);
  const [resending, setResending] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const emailForm = useForm<ForgotEmailValues>({
    resolver: zodResolver(forgotEmailSchema),
    defaultValues: { email: "" },
  });
  const resetForm = useForm<ForgotResetValues>({
    resolver: zodResolver(forgotResetSchema),
    defaultValues: { otp: "", newPassword: "", confirmPassword: "" },
  });

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current); }, []);

  const startCooldown = () => {
    setResendIn(RESEND_COOLDOWN_SECONDS);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setResendIn((s) => {
        if (s <= 1) { if (timerRef.current) clearInterval(timerRef.current); return 0; }
        return s - 1;
      });
    }, 1000);
  };

  const sendCode = async (data: ForgotEmailValues) => {
    setSending(true);
    try {
      const r = await fetch(`${apiBase()}/auth/merchant/password/forgot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: data.email }),
      });
      if (r.status === 429) {
        toast.error("Too many requests. Please wait before trying again.");
        return;
      }
      setEmail(data.email);
      setStage("reset");
      resetForm.reset();
      startCooldown();
      toast.success("If this account is registered, a password reset code has been sent.");
    } catch {
      setEmail(data.email);
      setStage("reset");
      startCooldown();
      toast.success("If this account is registered, a password reset code has been sent.");
    } finally {
      setSending(false);
    }
  };

  const resend = async () => {
    if (resendIn > 0 || resending) return;
    setResending(true);
    try {
      await fetch(`${apiBase()}/auth/merchant/password/forgot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: email }),
      });
      resetForm.setValue("otp", "");
      startCooldown();
      toast.success("A new code has been sent.");
    } catch {
      startCooldown();
    } finally {
      setResending(false);
    }
  };

  const doReset = async (data: ForgotResetValues) => {
    setResetting(true);
    try {
      const r = await fetch(`${apiBase()}/auth/merchant/password/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: email, otp: data.otp, newPassword: data.newPassword }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast.error((body as any)?.error ?? "Failed to reset password. Please try again.");
        if (r.status !== 429) resetForm.setValue("otp", "");
        return;
      }
      setStage("done");
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setResetting(false);
    }
  };

  if (stage === "done") {
    return (
      <div className="space-y-6 text-center">
        <div className="text-green-400 text-4xl">✓</div>
        <div>
          <p className="text-sm font-medium text-foreground">Password reset successfully</p>
          <p className="text-xs text-muted-foreground mt-1">You can now sign in with your new password.</p>
        </div>
        <Button className="w-full" onClick={onBack}>Back to sign in</Button>
      </div>
    );
  }

  if (stage === "email") {
    return (
      <Form {...emailForm}>
        <form onSubmit={emailForm.handleSubmit(sendCode)} className="space-y-6">
          <p className="text-sm text-muted-foreground">
            Enter your registered email and we'll send a one-time code to reset your password.
          </p>
          <FormField
            control={emailForm.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email address</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="email" placeholder="you@company.com" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" className="w-full" disabled={sending}>
            {sending ? "Sending code…" : "Send reset code"}
          </Button>
          <button type="button" className="w-full text-sm text-muted-foreground hover:text-foreground" onClick={onBack}>
            ← Back to sign in
          </button>
        </form>
      </Form>
    );
  }

  return (
    <Form {...resetForm}>
      <form onSubmit={resetForm.handleSubmit(doReset)} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Enter the 6-digit code sent to <span className="font-medium text-foreground">{email}</span> and choose a new password.
        </p>
        <FormField
          control={resetForm.control}
          name="otp"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Verification code</FormLabel>
              <FormControl>
                <OtpCodeInput
                  placeholder="------"
                  autoFocus
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={resetForm.control}
          name="newPassword"
          render={({ field }) => (
            <FormItem>
              <FormLabel>New password</FormLabel>
              <FormControl>
                <div className="relative">
                  <Input type={showNew ? "text" : "password"} autoComplete="new-password" placeholder="••••••••" className="pr-10" {...field} />
                  <button type="button" tabIndex={-1} className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground" onClick={() => setShowNew((s) => !s)}>
                    {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={resetForm.control}
          name="confirmPassword"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Confirm new password</FormLabel>
              <FormControl>
                <div className="relative">
                  <Input type={showConfirm ? "text" : "password"} autoComplete="new-password" placeholder="••••••••" className="pr-10" {...field} />
                  <button type="button" tabIndex={-1} className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground" onClick={() => setShowConfirm((s) => !s)}>
                    {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="w-full" disabled={resetting}>
          {resetting ? "Resetting…" : "Reset password"}
        </Button>
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setStage("email")}>
            Change email
          </button>
          <button
            type="button"
            className="text-primary hover:underline disabled:text-muted-foreground disabled:no-underline disabled:cursor-not-allowed"
            disabled={resendIn > 0 || resending}
            onClick={resend}
          >
            {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
          </button>
        </div>
      </form>
    </Form>
  );
}

// ---------- Google sign-in section ----------

function PayoutMerchantGoogleSignIn({ onSigningIn }: { onSigningIn: () => void }) {
  const { providers, loading } = useSocialProviders();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  if (loading || !providers.google.enabled || !providers.google.clientId) return null;

  const handleCredential = async (idToken: string) => {
    setBusy(true);
    try {
      const r = await fetch(`${apiBase()}/auth/merchant/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      const data = await r.json();
      if (r.status === 202 && data.needsRegistration) {
        toast.error("No Payout Merchant account found for this Google email. Please sign up first.");
        setBusy(false);
        return;
      }
      if (!r.ok) {
        toast.error(data.error ?? "Google sign-in failed");
        setBusy(false);
        return;
      }
      const userObj = (data.user ?? {}) as Record<string, unknown>;
      const role = typeof userObj["role"] === "string" ? userObj["role"] : "";
      const merchantType = typeof userObj["merchantType"] === "string" ? userObj["merchantType"] : "";
      if (!(role === "merchant" && merchantType === "PAYOUT_ONLY")) {
        toast.error("This portal is for Payout merchants only. Please use the regular merchant login.");
        setBusy(false);
        return;
      }
      toast.success("Welcome to your Payout Portal.");
      onSigningIn();
      queryClient.clear();
      saveAuthAndRedirect(data.token, userObj, "/payout-merchant/dashboard");
    } catch {
      toast.error("Google sign-in failed. Please try again.");
      setBusy(false);
    }
  };

  return (
    <div className="mb-6">
      <div className="relative flex items-center gap-3 mb-4">
        <div className="flex-1 h-px bg-border" />
        <span className="text-xs text-muted-foreground shrink-0">or continue with</span>
        <div className="flex-1 h-px bg-border" />
      </div>
      <GoogleSignInButton
        clientId={providers.google.clientId!}
        onCredential={handleCredential}
        onError={(msg) => toast.error(msg)}
        disabled={busy}
        text="continue_with"
      />
    </div>
  );
}

// ---------- Page ----------

export default function PayoutMerchantLogin() {
  const [tab, setTab] = useState<"password" | "otp" | "forgot">("password");
  const [otpPrefill, setOtpPrefill] = useState<string>("");
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  if (signingIn) {
    return (
      <AuthLayout title="Payout Merchant Portal" subtitle="Sign in to your RasoKart Payout account">
        <div className="flex flex-col items-center justify-center py-12 gap-3 text-muted-foreground">
          <div className="h-6 w-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          <p className="text-sm">Signing you in…</p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Payout Merchant Portal" subtitle="Sign in to your RasoKart Payout account">
      {rateLimitSeconds !== null && (
        <div className="mb-6">
          <RateLimitBanner
            retryAfterSeconds={rateLimitSeconds}
            message="Too many attempts. Please wait before trying again."
            onDismiss={() => setRateLimitSeconds(null)}
          />
        </div>
      )}
      <PayoutMerchantGoogleSignIn onSigningIn={() => setSigningIn(true)} />

      <Tabs value={tab} onValueChange={(v) => setTab(v as "password" | "otp" | "forgot")} className="w-full">
        <TabsList className="grid w-full grid-cols-3 mb-6">
          <TabsTrigger value="password">Password</TabsTrigger>
          <TabsTrigger value="otp">Email / OTP</TabsTrigger>
          <TabsTrigger value="forgot">Forgot Password</TabsTrigger>
        </TabsList>

        <TabsContent value="password">
          <PasswordLoginTab
            onRateLimited={setRateLimitSeconds}
            onSigningIn={() => setSigningIn(true)}
            onForgot={() => setTab("forgot")}
            onSwitchToEmailOtp={(email) => {
              if (email) setOtpPrefill(email);
              setTab("otp");
            }}
          />
        </TabsContent>

        <TabsContent value="otp">
          <OtpLoginTab
            onRateLimited={setRateLimitSeconds}
            onSigningIn={() => setSigningIn(true)}
            initialIdentifier={otpPrefill}
          />
        </TabsContent>

        <TabsContent value="forgot">
          <ForgotPasswordTab onBack={() => setTab("password")} />
        </TabsContent>
      </Tabs>

      <div className="text-center mt-6 text-sm text-muted-foreground space-y-2">
        <p>
          New to RasoKart Payouts?{" "}
          <Link href="/payout-merchant/signup" className="text-primary hover:underline font-medium">
            Create an account
          </Link>
        </p>
        <p>
          <Link href="/" className="text-muted-foreground/60 hover:text-muted-foreground text-xs">
            ← Back to RasoKart
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
