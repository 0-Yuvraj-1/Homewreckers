import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
} from "lucide-react";
import { LiquidBackground } from "../components/LiquidBackground";
import SpecularButton from "../components/SpecularButton";
import { VaultLogo } from "../components/VaultLogo";
import {
  AuthActionError,
  loginWithGoogle,
  register,
  type AuthUser,
} from "../services/authService";

import firebaseConfig from "../../../firebase-applet-config.json";

interface RegisterScreenProps {
  apiOnline?: boolean;
  onSuccess: (user: AuthUser) => void;
  onNavigate: (path: "/login") => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIREBASE_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;
const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

function computePasswordStrength(pw: string): {
  label: string;
  segments: number;
  entropyBits: number;
  tone: "weak" | "fair" | "strong";
} {
  if (!pw) return { label: "Empty", segments: 0, entropyBits: 0, tone: "weak" };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
  const entropyBits = Math.round(pw.length * Math.log2(Math.max(1, pool)));
  if (entropyBits < 36) {
    return { label: "Weak", segments: 1, entropyBits, tone: "weak" };
  }
  if (entropyBits < 56) {
    return { label: "Fair", segments: 2, entropyBits, tone: "fair" };
  }
  if (entropyBits < 76) {
    return { label: "Moderate", segments: 3, entropyBits, tone: "fair" };
  }
  return { label: "Strong", segments: 4, entropyBits, tone: "strong" };
}

export function RegisterScreen({
  onSuccess,
  onNavigate,
}: RegisterScreenProps) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [agreedTerms, setAgreedTerms] = useState(false);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorCode, setFormErrorCode] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);

  const strength = useMemo(() => computePasswordStrength(password), [password]);

  // Matching subtle 3D tilt + specular surface sheen from LoginScreen
  useEffect(() => {
    const card = cardRef.current;
    const sheen = sheenRef.current;
    if (!card || !sheen) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finePointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
    if (motionQuery.matches || !finePointerQuery.matches) return;

    let targetRx = 0;
    let targetRy = 0;
    let currentRx = 0;
    let currentRy = 0;
    let targetSx = 50;
    let targetSy = 50;
    let currentSx = 50;
    let currentSy = 50;
    let targetOpacity = 0;
    let currentOpacity = 0;
    let rafId = 0;
    let running = false;

    const animate = () => {
      const ease = 0.08;
      currentRx += (targetRx - currentRx) * ease;
      currentRy += (targetRy - currentRy) * ease;
      currentSx += (targetSx - currentSx) * ease;
      currentSy += (targetSy - currentSy) * ease;
      currentOpacity += (targetOpacity - currentOpacity) * ease;

      card.style.transform = `perspective(1200px) rotateX(${currentRx.toFixed(3)}deg) rotateY(${currentRy.toFixed(3)}deg)`;
      sheen.style.opacity = currentOpacity.toFixed(3);
      sheen.style.background = `radial-gradient(380px circle at ${currentSx.toFixed(1)}% ${currentSy.toFixed(1)}%, rgba(59, 130, 246, 0.08), transparent 68%)`;

      const settled =
        Math.abs(targetRx - currentRx) < 0.01 &&
        Math.abs(targetRy - currentRy) < 0.01 &&
        Math.abs(targetSx - currentSx) < 0.05 &&
        Math.abs(targetSy - currentSy) < 0.05 &&
        Math.abs(targetOpacity - currentOpacity) < 0.005;

      if (!settled) {
        rafId = window.requestAnimationFrame(animate);
      } else {
        running = false;
      }
    };

    const ensureLoop = () => {
      if (!running && !motionQuery.matches) {
        running = true;
        rafId = window.requestAnimationFrame(animate);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const rect = card.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));

      targetRx = -ny * 1.5;
      targetRy = nx * 1.5;
      targetSx = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      targetSy = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
      targetOpacity = 1;
      ensureLoop();
    };

    const handlePointerLeave = () => {
      targetRx = 0;
      targetRy = 0;
      targetOpacity = 0;
      ensureLoop();
    };

    const handleMotionChange = () => {
      if (motionQuery.matches) {
        window.cancelAnimationFrame(rafId);
        running = false;
        card.style.transform = "";
        sheen.style.opacity = "0";
      }
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("mouseleave", handlePointerLeave);
    motionQuery.addEventListener("change", handleMotionChange);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("mouseleave", handlePointerLeave);
      motionQuery.removeEventListener("change", handleMotionChange);
      card.style.transform = "";
    };
  }, []);

  const triggerShake = () => {
    setIsShaking(false);
    window.requestAnimationFrame(() => {
      setIsShaking(true);
    });
  };

  const validate = (): boolean => {
    let valid = true;
    if (!fullName.trim()) {
      setNameError("Full name is required.");
      valid = false;
    } else {
      setNameError(null);
    }

    if (!EMAIL_RE.test(email.trim())) {
      setEmailError("Please enter a valid email address.");
      valid = false;
    } else {
      setEmailError(null);
    }

    if (password.length < 8) {
      setPasswordError("Password must be at least 8 characters.");
      valid = false;
    } else {
      setPasswordError(null);
    }

    if (confirmPassword !== password) {
      setConfirmError("Passwords do not match.");
      valid = false;
    } else {
      setConfirmError(null);
    }

    if (!agreedTerms) {
      setTermsError("You must agree to the Terms before registering.");
      valid = false;
    } else {
      setTermsError(null);
    }

    return valid;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormErrorCode(null);
    if (!validate()) {
      triggerShake();
      return;
    }

    setSubmitting(true);
    try {
      const user = await register(fullName, email, password);
      onSuccess(user);
    } catch (err) {
      setFormErrorCode(err instanceof AuthActionError ? err.code : null);
      setFormError(
        err instanceof Error
          ? err.message
          : "Account creation failed. Please try again."
      );
      triggerShake();
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setFormError(null);
    setFormErrorCode(null);
    setGoogleSubmitting(true);
    try {
      const user = await loginWithGoogle(true);
      onSuccess(user);
    } catch (err) {
      setFormErrorCode(err instanceof AuthActionError ? err.code : null);
      setFormError(
        err instanceof Error ? err.message : "Google sign-in failed."
      );
      triggerShake();
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const busy = submitting || googleSubmitting;

  return (
    <div className="vault-login-shell relative min-h-screen w-full overflow-hidden flex items-center justify-center px-4 py-8 sm:px-6">
      <LiquidBackground />

      <main className="relative z-10 w-[92vw] max-w-[460px] vault-login-entrance">
        <div
          className={isShaking ? "vault-login-shake" : undefined}
          onAnimationEnd={() => setIsShaking(false)}
        >
          <div
            ref={cardRef}
            className="vault-glass-card relative overflow-hidden rounded-[28px] p-6 sm:p-8 transition-[box-shadow] duration-200 will-change-transform"
          >
            {/* Subtle cursor-following reflection layer */}
            <div
              ref={sheenRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-0"
            />

            <div className="relative z-10 space-y-5">
              {/* Brand header matching LoginScreen */}
              <div className="space-y-4">
                <VaultLogo
                  fullForm="Visual Adaptive Unseen-data Layering Technology"
                  subtitle=""
                  size="lg"
                  showMediaScope={false}
                />

                <div className="space-y-1">
                  <h1 className="text-[28px] font-semibold tracking-tight text-white leading-tight">
                    Create account
                  </h1>
                  <p className="text-xs text-slate-300/80">
                    Register a new account for secure VAULT access.
                  </p>
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-2xl bg-red-500/15 border border-red-400/35 px-4 py-3 text-xs text-red-100 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" aria-hidden="true" />
                  <div className="space-y-2">
                    <p className="leading-relaxed">{formError}</p>
                    {formErrorCode === "auth/operation-not-allowed" && (
                      <a
                        href={FIREBASE_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#60A5FA] hover:text-white underline font-medium"
                      >
                        <span>Open Sign-in methods in Firebase</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                    {formErrorCode === "auth/unauthorized-domain" && (
                      <div className="flex flex-wrap items-center gap-3">
                        <a
                          href={FIREBASE_AUTH_SETTINGS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#60A5FA] hover:text-white underline font-medium"
                        >
                          <span>Open Authorized domains</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(window.location.hostname);
                            setCopiedDomain(true);
                            window.setTimeout(() => setCopiedDomain(false), 2000);
                          }}
                          className="text-slate-200 hover:text-white underline font-medium cursor-pointer"
                        >
                          {copiedDomain ? "Copied domain" : "Copy domain"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
                {/* Full Name */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="register-name"
                    className="block text-[13px] font-medium text-slate-200"
                  >
                    Full Name
                  </label>
                  <input
                    id="register-name"
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (nameError) setNameError(null);
                    }}
                    placeholder="Ada Lovelace"
                    aria-invalid={nameError ? "true" : "false"}
                    className={`vault-login-input w-full rounded-[14px] px-4 py-2.5 text-sm ${
                      nameError ? "!border-red-400/75" : ""
                    }`}
                  />
                  {nameError && <p className="text-xs text-red-300">{nameError}</p>}
                </div>

                {/* Email */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="register-email"
                    className="block text-[13px] font-medium text-slate-200"
                  >
                    Email
                  </label>
                  <input
                    id="register-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="username@gmail.com"
                    aria-invalid={emailError ? "true" : "false"}
                    className={`vault-login-input w-full rounded-[14px] px-4 py-2.5 text-sm ${
                      emailError ? "!border-red-400/75" : ""
                    }`}
                  />
                  {emailError && <p className="text-xs text-red-300">{emailError}</p>}
                </div>

                {/* Password */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="register-password"
                    className="block text-[13px] font-medium text-slate-200"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="register-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (passwordError) setPasswordError(null);
                      }}
                      placeholder="Minimum 8 characters"
                      aria-invalid={passwordError ? "true" : "false"}
                      className={`vault-login-input w-full rounded-[14px] pl-4 pr-11 py-2.5 text-sm ${
                        passwordError ? "!border-red-400/75" : ""
                      }`}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {passwordError && (
                    <p className="text-xs text-red-300">{passwordError}</p>
                  )}
                </div>

                {/* Live 4-segment Password Strength Bar */}
                <div className="rounded-[14px] bg-white/[0.03] border border-white/10 px-3.5 py-2.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="uppercase tracking-[0.14em] text-[10px] font-semibold text-slate-400">
                      Password Strength
                    </span>
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        strength.tone === "strong"
                          ? "text-emerald-400"
                          : strength.tone === "fair"
                          ? "text-amber-300"
                          : "text-slate-300"
                      }`}
                    >
                      {strength.label} • {strength.entropyBits} bits
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((seg) => (
                      <div
                        key={seg}
                        className={`h-1.5 rounded-full transition-colors ${
                          seg <= strength.segments
                            ? strength.tone === "strong"
                              ? "bg-emerald-400"
                              : strength.tone === "fair"
                              ? "bg-amber-400"
                              : "bg-red-400"
                            : "bg-white/10"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                {/* Confirm Password */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="register-confirm-password"
                    className="block text-[13px] font-medium text-slate-200"
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <input
                      id="register-confirm-password"
                      type={showConfirm ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (confirmError) setConfirmError(null);
                      }}
                      placeholder="Re-enter password"
                      aria-invalid={confirmError ? "true" : "false"}
                      className={`vault-login-input w-full rounded-[14px] pl-4 pr-11 py-2.5 text-sm ${
                        confirmError ? "!border-red-400/75" : ""
                      }`}
                    />
                    <button
                      type="button"
                      aria-label={showConfirm ? "Hide confirmation" : "Show confirmation"}
                      onClick={() => setShowConfirm((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      {showConfirm ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {confirmError && (
                    <p className="text-xs text-red-300">{confirmError}</p>
                  )}
                </div>

                {/* Terms Checkbox */}
                <div className="space-y-1 pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={agreedTerms}
                      onChange={(e) => {
                        setAgreedTerms(e.target.checked);
                        if (termsError) setTermsError(null);
                      }}
                      className="w-4 h-4 rounded border-white/25 bg-[#0B0F1A] accent-[#3B82F6] cursor-pointer"
                    />
                    <span>I agree to the Terms</span>
                  </label>
                  {termsError && (
                    <p className="text-xs text-red-300">{termsError}</p>
                  )}
                </div>

                {/* Primary Submit with SpecularButton */}
                <SpecularButton
                  type="submit"
                  disabled={busy}
                  size="md"
                  radius={18}
                  tint="#ffffff"
                  tintOpacity={0.04}
                  textColor="#f5f5f5"
                  lineColor="#ffffff"
                  baseColor="#525252"
                  intensity={1}
                  idleIntensity={0.35}
                  shineSize={10}
                  shineFade={34}
                  thickness={1.2}
                  glow={1}
                  followMouse
                  proximity={250}
                  className="w-full font-semibold mt-2"
                >
                  {submitting && (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  )}
                  <span>{submitting ? "Creating Account..." : "Create Account"}</span>
                </SpecularButton>
              </form>

              {/* Divider */}
              <div className="flex items-center gap-3 text-xs text-slate-400">
                <div className="h-px flex-1 bg-white/10" />
                <span>or continue with</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              {/* Google Sign-In with SpecularButton */}
              <SpecularButton
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                size="md"
                radius={18}
                tint="#ffffff"
                tintOpacity={0.04}
                textColor="#f5f5f5"
                lineColor="#ffffff"
                baseColor="#525252"
                intensity={1}
                idleIntensity={0.35}
                shineSize={10}
                shineFade={34}
                thickness={1.2}
                glow={1}
                followMouse
                proximity={250}
                className="w-full font-medium"
              >
                {googleSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#60A5FA]" aria-hidden="true" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                )}
                <span>{googleSubmitting ? "Connecting Google..." : "Continue with Google"}</span>
              </SpecularButton>

              {/* Login link */}
              <p className="text-center text-xs text-slate-400 pt-2">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => onNavigate("/login")}
                  className="text-[#60A5FA] hover:text-white font-semibold underline underline-offset-2 transition-colors cursor-pointer"
                >
                  Sign in
                </button>
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
