import { useMemo, useState, type FormEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MessageSquareLock,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { GlassTile } from "../components/GlassTile";
import {
  DEFAULT_PBKDF2_ITERATIONS,
  encryptVaultMessage,
  evaluatePassphraseStrength,
  type EncryptMessageResult,
} from "../utils/messageCrypto";

interface EncryptMessageScreenProps {
  onGoToDecrypt: () => void;
}

type EncryptStatus = "ready" | "encrypting" | "success" | "error";

const utf8Encoder = new TextEncoder();

export function EncryptMessageScreen({ onGoToDecrypt }: EncryptMessageScreenProps) {
  const [message, setMessage] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [status, setStatus] = useState<EncryptStatus>("ready");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<EncryptMessageResult | null>(null);
  const [copied, setCopied] = useState(false);

  const messageBytes = useMemo(
    () => utf8Encoder.encode(message).byteLength,
    [message]
  );
  const strength = useMemo(
    () => evaluatePassphraseStrength(passphrase),
    [passphrase]
  );
  const passphrasesMismatch =
    confirmPassphrase.length > 0 && passphrase !== confirmPassphrase;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCopied(false);

    if (!message.length) {
      setError("Enter a confidential message to encrypt.");
      setStatus("error");
      return;
    }
    if (!passphrase.length) {
      setError("Enter a strong encryption passphrase.");
      setStatus("error");
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError("Passphrases do not match. Re-enter the same passphrase in both fields.");
      setStatus("error");
      return;
    }

    setResult(null);
    setStatus("encrypting");

    // Yield one frame so the encrypting indicator paints before PBKDF2 runs
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));

    try {
      const encrypted = await encryptVaultMessage({
        message,
        passphrase,
        iterations: DEFAULT_PBKDF2_ITERATIONS,
      });
      setResult(encrypted);
      setStatus("success");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Encryption failed in this browser. Please try again."
      );
      setStatus("error");
    }
  };

  const handleCopy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.envelope);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setError("Clipboard access was blocked by the browser. Select the encrypted text and copy it manually.");
    }
  };

  const handleDownloadVaultFile = () => {
    if (!result) return;
    const blob = new Blob([result.envelope], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    link.href = url;
    link.download = `vault-message-${stamp}.vault`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleClear = () => {
    setMessage("");
    setPassphrase("");
    setConfirmPassphrase("");
    setResult(null);
    setError(null);
    setCopied(false);
    setStatus("ready");
  };

  const statusLabel =
    status === "encrypting"
      ? "Encrypting message"
      : status === "success"
      ? "Encryption successful"
      : status === "error"
      ? "Action needed"
      : "Ready to encrypt";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/12 pb-5">
        <div className="flex items-center gap-4">
          <GlassTile tone="blue" size="lg">
            <MessageSquareLock className="w-5 h-5" strokeWidth={2} />
          </GlassTile>
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Encrypt Message
            </h1>
            <p className="text-sm text-slate-300/80">
              Encrypt a private message locally in your browser and share it safely through WhatsApp or as a <span className="font-mono text-sky-200">.vault</span> file.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToDecrypt}
          className="rounded-xl px-4 py-2 vault-glass-btn text-xs font-medium inline-flex items-center gap-2 shrink-0 cursor-pointer self-start lg:self-auto"
        >
          <span>Open Decrypt Message</span>
          <ArrowRight className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />
        </button>
      </div>

      {/* Zero-Trace Local Notice */}
      <div className="rounded-2xl border vault-glass-accent-blue px-4 py-3 text-xs text-slate-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-sky-300" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-white font-semibold">Client-side only:</strong>{" "}
          Your plaintext message and passphrase never leave this browser, are never sent to the backend, and are never saved to browser storage or Firestore.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Input Form */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="lg:col-span-6 rounded-[24px] border vault-panel p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3 gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-100">
              1. Compose &amp; Protect
            </span>
            <span
              className={`text-xs font-medium ${
                status === "encrypting"
                  ? "text-sky-300"
                  : status === "success"
                  ? "text-emerald-300"
                  : status === "error"
                  ? "text-rose-300"
                  : "text-slate-300/80"
              }`}
            >
              {statusLabel}
            </span>
          </div>

          {/* Plaintext message */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="encrypt-message-input"
                className="text-xs font-medium text-slate-200"
              >
                Confidential Message
              </label>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {message.length.toLocaleString()} chars · {messageBytes.toLocaleString()} bytes
              </span>
            </div>
            <textarea
              id="encrypt-message-input"
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (status === "error") {
                  setError(null);
                  setStatus("ready");
                }
              }}
              rows={6}
              placeholder="Write the private message you want to protect..."
              className="vault-glass-input w-full rounded-2xl px-3.5 py-3 text-sm leading-relaxed resize-y min-h-[140px] placeholder:text-slate-400"
            />
          </div>

          {/* Passphrase */}
          <div className="space-y-2">
            <label
              htmlFor="encrypt-passphrase-input"
              className="block text-xs font-medium text-slate-200"
            >
              Encryption Passphrase
            </label>
            <div className="relative">
              <input
                id="encrypt-passphrase-input"
                type={showPassphrase ? "text" : "password"}
                autoComplete="new-password"
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                  if (status === "error") {
                    setError(null);
                    setStatus("ready");
                  }
                }}
                placeholder="Enter a strong, unique passphrase"
                className="vault-glass-input w-full rounded-2xl pl-3.5 pr-10 py-2.5 text-sm placeholder:text-slate-400"
              />
              <button
                type="button"
                aria-label={showPassphrase ? "Hide passphrase" : "Show passphrase"}
                onClick={() => setShowPassphrase((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-300 hover:text-white cursor-pointer"
              >
                {showPassphrase ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Strength meter */}
            <div className="rounded-2xl border vault-inset px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="uppercase tracking-[0.12em] text-slate-400 font-semibold">
                  Passphrase Strength
                </span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    strength.score >= 3
                      ? "text-emerald-300"
                      : strength.score === 2
                      ? "text-amber-300"
                      : strength.score === 1
                      ? "text-rose-300"
                      : "text-slate-400"
                  }`}
                >
                  {strength.label}
                  {strength.score > 0 ? ` · ~${strength.entropyBits} bits` : ""}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[1, 2, 3, 4].map((seg) => (
                  <div
                    key={seg}
                    className={`h-1.5 rounded-full transition-colors ${
                      seg <= strength.score
                        ? strength.score >= 3
                          ? "bg-emerald-400"
                          : strength.score === 2
                          ? "bg-amber-400"
                          : "bg-rose-400"
                        : "bg-white/10"
                    }`}
                  />
                ))}
              </div>
              {passphrase.length > 0 && !strength.meetsRecommended && (
                <p className="text-[11px] text-amber-200/90 leading-snug">
                  Use a longer passphrase (12+ characters with mixed words, numbers, or symbols) for stronger protection.
                </p>
              )}
            </div>
          </div>

          {/* Confirm Passphrase */}
          <div className="space-y-2">
            <label
              htmlFor="encrypt-confirm-passphrase-input"
              className="block text-xs font-medium text-slate-200"
            >
              Confirm Passphrase
            </label>
            <div className="relative">
              <input
                id="encrypt-confirm-passphrase-input"
                type={showConfirm ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassphrase}
                onChange={(e) => {
                  setConfirmPassphrase(e.target.value);
                  if (status === "error") {
                    setError(null);
                    setStatus("ready");
                  }
                }}
                placeholder="Re-enter encryption passphrase"
                className={`vault-glass-input w-full rounded-2xl pl-3.5 pr-10 py-2.5 text-sm placeholder:text-slate-400 ${
                  passphrasesMismatch ? "!border-rose-400/70" : ""
                }`}
              />
              <button
                type="button"
                aria-label={showConfirm ? "Hide confirmation passphrase" : "Show confirmation passphrase"}
                onClick={() => setShowConfirm((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-300 hover:text-white cursor-pointer"
              >
                {showConfirm ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {passphrasesMismatch && (
              <p className="text-xs text-rose-300">Passphrases do not match.</p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-3 text-xs text-rose-100 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" aria-hidden="true" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              id="encrypt-message-btn"
              type="submit"
              disabled={status === "encrypting"}
              className="flex-1 min-w-[180px] rounded-xl py-3 px-5 vault-glass-btn-blue disabled:opacity-50 disabled:cursor-not-allowed text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              {status === "encrypting" ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Lock className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {status === "encrypting" ? "Encrypting message..." : "Encrypt Message"}
              </span>
            </button>

            <button
              type="button"
              onClick={handleClear}
              disabled={status === "encrypting"}
              className="rounded-xl py-3 px-4 vault-glass-btn text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </form>

        {/* Right: Encrypted Output & Sharing */}
        <section
          className={`lg:col-span-6 rounded-[24px] border p-5 sm:p-6 space-y-5 ${
            result ? "vault-glass-accent-green" : "vault-panel"
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3 gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-100">
              2. Share Encrypted Payload
            </span>
            <span
              className={`text-xs font-semibold ${
                status === "success"
                  ? "text-emerald-300"
                  : status === "encrypting"
                  ? "text-sky-300"
                  : "text-slate-300/75"
              }`}
            >
              {status === "success"
                ? "Encryption successful"
                : status === "encrypting"
                ? "Encrypting message"
                : "Ready to encrypt"}
            </span>
          </div>

          {status === "encrypting" ? (
            <div className="rounded-2xl border vault-inset px-6 py-16 text-center space-y-3">
              <Loader2 className="w-7 h-7 animate-spin text-sky-300 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-white">Encrypting message...</p>
              <p className="text-xs text-slate-300/80 max-w-sm mx-auto leading-relaxed">
                Deriving a 256-bit key with PBKDF2-SHA256 ({DEFAULT_PBKDF2_ITERATIONS.toLocaleString()} iterations) and sealing with AES-256-GCM.
              </p>
            </div>
          ) : !result ? (
            <div className="rounded-2xl border vault-inset px-6 py-14 text-center space-y-3">
              <div className="flex justify-center">
                <GlassTile tone="blue" size="lg">
                  <Lock className="w-5 h-5" strokeWidth={2} />
                </GlassTile>
              </div>
              <p className="text-sm font-medium text-white">Ready to encrypt</p>
              <p className="text-xs text-slate-300/75 max-w-sm mx-auto leading-relaxed">
                Enter your confidential message and passphrase on the left to generate a tamper-evident <span className="font-mono text-sky-200">VAULT-MESSAGE-V1</span> payload ready for WhatsApp.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Encryption Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 rounded-2xl border vault-inset divide-x divide-y sm:divide-y-0 divide-white/10 font-mono tabular-nums overflow-hidden">
                <div className="p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-sans">
                    Cipher
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-white">
                    {result.metadata.algorithm}
                  </span>
                </div>
                <div className="p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-sans">
                    Iterations
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-sky-200">
                    {result.metadata.iterations.toLocaleString()}
                  </span>
                </div>
                <div className="p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-sans">
                    Payload Size
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-white">
                    {result.metadata.envelopeLength.toLocaleString()} chars
                  </span>
                </div>
                <div className="p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-sans">
                    Time
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-emerald-300">
                    {result.metadata.durationMs} ms
                  </span>
                </div>
              </div>

              {/* Copyable Envelope */}
              <div className="space-y-1.5">
                <label
                  htmlFor="encrypted-payload-output"
                  className="text-[11px] uppercase tracking-[0.12em] font-semibold text-slate-300 block"
                >
                  Encrypted Sharing Format
                </label>
                <textarea
                  id="encrypted-payload-output"
                  readOnly
                  value={result.envelope}
                  rows={8}
                  onFocus={(e) => e.currentTarget.select()}
                  className="vault-glass-input w-full rounded-2xl px-3.5 py-3 text-xs font-mono leading-relaxed text-sky-100 select-all"
                />
              </div>

              {/* Large Payload Truncation Warning */}
              {result.whatsapp.isTooLargeForLink && (
                <div className="rounded-2xl border border-amber-400/35 bg-amber-500/12 px-3.5 py-3 text-xs text-amber-100 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" aria-hidden="true" />
                  <p className="leading-relaxed">
                    This encrypted payload is large and may be truncated in a WhatsApp prefill link. Please <strong>download the .vault file</strong> and send it as a document attachment instead.
                  </p>
                </div>
              )}

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  id="copy-encrypted-message-btn"
                  type="button"
                  onClick={handleCopy}
                  className="rounded-xl py-2.5 px-4 vault-glass-btn-blue text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{copied ? "Copied Encrypted Message" : "Copy Encrypted Message"}</span>
                </button>

                <button
                  id="download-vault-file-btn"
                  type="button"
                  onClick={handleDownloadVaultFile}
                  className="rounded-xl py-2.5 px-4 vault-glass-btn text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-sky-300" aria-hidden="true" />
                  <span>Download .vault File</span>
                </button>
              </div>

              <a
                id="share-whatsapp-link"
                href={result.whatsapp.url}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full rounded-xl py-2.5 px-4 vault-glass-btn-green text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
                <span>
                  {result.whatsapp.isTooLargeForLink
                    ? "Open WhatsApp (Review for Truncation)"
                    : "Share through WhatsApp"}
                </span>
              </a>

              {/* Separate Channel Reminder */}
              <div className="rounded-2xl border vault-inset px-3.5 py-3 text-xs text-slate-300 leading-relaxed">
                <strong className="text-white">Security reminder:</strong> WhatsApp will open with the encrypted message prefilled so you can review it manually before sending. Share the passphrase through a <strong>separate trusted channel</strong> — never in the same WhatsApp message.
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
