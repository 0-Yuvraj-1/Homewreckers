import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileUp,
  Loader2,
  MessageSquareText,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { GlassTile } from "../components/GlassTile";
import {
  decryptVaultMessage,
  MessageCryptoError,
  parseVaultMessageEnvelope,
  type DecryptMessageResult,
} from "../utils/messageCrypto";

interface DecryptMessageScreenProps {
  onGoToEncrypt: () => void;
}

type DecryptStatus = "ready" | "decrypting" | "recovered" | "failed";

export function DecryptMessageScreen({ onGoToEncrypt }: DecryptMessageScreenProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [payloadInput, setPayloadInput] = useState("");
  const [loadedFilename, setLoadedFilename] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);

  const [status, setStatus] = useState<DecryptStatus>("ready");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DecryptMessageResult | null>(null);
  const [copied, setCopied] = useState(false);

  // Structural format check only (never claims authenticity before AES-GCM decrypt)
  const formatHint = useMemo(() => {
    if (!payloadInput.trim()) return null;
    try {
      const parsed = parseVaultMessageEnvelope(payloadInput);
      return {
        valid: true as const,
        label: `VAULT-MESSAGE-V${parsed.envelope.v} detected · ${parsed.envelope.alg} · ${parsed.envelope.iter.toLocaleString()} iterations`,
      };
    } catch (err) {
      return {
        valid: false as const,
        label:
          err instanceof MessageCryptoError
            ? err.message
            : "Unrecognized payload format.",
      };
    }
  }, [payloadInput]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("The selected file exceeds the 2 MB limit for encrypted text messages.");
      setStatus("failed");
      return;
    }
    try {
      const text = await file.text();
      setPayloadInput(text);
      setLoadedFilename(file.name);
      setResult(null);
      setError(null);
      setStatus("ready");
    } catch {
      setError("Could not read the selected file.");
      setStatus("failed");
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    setCopied(false);

    if (!payloadInput.trim()) {
      setError("Paste an encrypted VAULT-MESSAGE-V1 payload or upload a .vault file.");
      setStatus("failed");
      return;
    }
    if (!passphrase.length) {
      setError("Enter the encryption passphrase to unlock this message.");
      setStatus("failed");
      return;
    }

    setStatus("decrypting");
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));

    try {
      const decrypted = await decryptVaultMessage({
        payload: payloadInput,
        passphrase,
      });
      setResult(decrypted);
      setStatus("recovered");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Invalid passphrase or corrupted payload."
      );
      setStatus("failed");
    }
  };

  const handleCopyPlaintext = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.plaintext);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDownloadPlaintext = () => {
    if (!result) return;
    const blob = new Blob([result.plaintext], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "vault-decrypted-message.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleClear = () => {
    setPayloadInput("");
    setLoadedFilename(null);
    setPassphrase("");
    setResult(null);
    setError(null);
    setCopied(false);
    setStatus("ready");
  };

  const statusText =
    status === "decrypting"
      ? "Decrypting message"
      : status === "recovered"
      ? "Message recovered"
      : status === "failed"
      ? "Invalid passphrase or corrupted payload"
      : "Ready to decrypt";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/12 pb-5">
        <div className="flex items-center gap-4">
          <GlassTile tone="teal" size="lg">
            <MessageSquareText className="w-5 h-5" strokeWidth={2} />
          </GlassTile>
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Decrypt Message
            </h1>
            <p className="text-sm text-slate-300/80">
              Paste an encrypted <span className="font-mono text-cyan-200">VAULT-MESSAGE-V1</span> message from WhatsApp or upload a <span className="font-mono text-cyan-200">.vault</span> file to verify and recover the original text.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToEncrypt}
          className="rounded-xl px-4 py-2 vault-glass-btn text-xs font-medium inline-flex items-center gap-2 shrink-0 cursor-pointer self-start lg:self-auto"
        >
          <span>Open Encrypt Message</span>
          <ArrowRight className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
        </button>
      </div>

      {/* Zero-Trace Notice */}
      <div className="rounded-2xl border vault-glass-accent-teal px-4 py-3 text-xs text-slate-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-cyan-300" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-white font-semibold">Verified locally:</strong>{" "}
          Decryption and AES-256-GCM integrity verification happen entirely inside your browser. Neither the ciphertext nor the recovered message is uploaded to any server.
        </p>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".vault,.txt,text/plain"
        className="sr-only"
        onChange={handleFileChange}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Input Form */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="lg:col-span-6 rounded-[24px] border vault-panel p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3 gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-100">
              1. Paste Encrypted Payload
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs font-medium text-cyan-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upload .vault</span>
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="decrypt-payload-input"
                className="text-xs font-medium text-slate-200"
              >
                Encrypted Message
              </label>
              {loadedFilename && (
                <span className="text-[11px] font-mono text-cyan-200 truncate max-w-[200px]">
                  {loadedFilename}
                </span>
              )}
            </div>
            <textarea
              id="decrypt-payload-input"
              value={payloadInput}
              onChange={(e) => {
                setPayloadInput(e.target.value);
                setLoadedFilename(null);
                if (status === "failed") {
                  setError(null);
                  setStatus("ready");
                }
              }}
              rows={7}
              placeholder={"VAULT-MESSAGE-V1\nPaste the full encrypted message received through WhatsApp..."}
              className="vault-glass-input w-full rounded-2xl px-3.5 py-3 text-xs font-mono leading-relaxed resize-y min-h-[160px] placeholder:text-slate-400"
            />
            {formatHint && (
              <p
                className={`text-[11px] leading-snug ${
                  formatHint.valid ? "text-cyan-200" : "text-amber-200"
                }`}
              >
                {formatHint.label}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label
              htmlFor="decrypt-passphrase-input"
              className="block text-xs font-medium text-slate-200"
            >
              Encryption Passphrase
            </label>
            <div className="relative">
              <input
                id="decrypt-passphrase-input"
                type={showPassphrase ? "text" : "password"}
                autoComplete="off"
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                  if (status === "failed") {
                    setError(null);
                    setStatus("ready");
                  }
                }}
                placeholder="Enter the passphrase shared separately"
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
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              id="decrypt-message-btn"
              type="submit"
              disabled={status === "decrypting"}
              className="flex-1 min-w-[180px] rounded-xl py-3 px-5 vault-glass-btn-teal disabled:opacity-50 disabled:cursor-not-allowed text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              {status === "decrypting" ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Unlock className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {status === "decrypting" ? "Decrypting message..." : "Decrypt Message"}
              </span>
            </button>

            <button
              type="button"
              onClick={handleClear}
              disabled={status === "decrypting"}
              className="rounded-xl py-3 px-4 vault-glass-btn text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </form>

        {/* Right: Recovered Message Panel */}
        <section
          className={`lg:col-span-6 rounded-[24px] border p-5 sm:p-6 space-y-5 ${
            result ? "vault-glass-accent-green" : "vault-panel"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between border-b border-white/10 pb-3 gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-100">
              2. Recovered Message
            </span>
            <span
              className={`text-xs font-semibold ${
                status === "recovered"
                  ? "text-emerald-300"
                  : status === "decrypting"
                  ? "text-cyan-300"
                  : status === "failed"
                  ? "text-rose-300"
                  : "text-slate-300/75"
              }`}
            >
              {statusText}
            </span>
          </div>

          {status === "decrypting" ? (
            <div className="rounded-2xl border vault-inset px-6 py-16 text-center space-y-3">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-300 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-white">Decrypting message...</p>
              <p className="text-xs text-slate-300/80 max-w-sm mx-auto leading-relaxed">
                Deriving the key and verifying the AES-256-GCM authentication tag.
              </p>
            </div>
          ) : status === "failed" && error ? (
            <div
              role="alert"
              className="rounded-2xl border border-rose-400/35 bg-rose-500/15 p-5 space-y-2.5"
            >
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="w-5 h-5 text-rose-300 shrink-0" aria-hidden="true" />
                <p className="text-sm font-semibold text-rose-100">
                  Invalid passphrase or corrupted payload
                </p>
              </div>
              <p className="text-xs text-rose-100/90 leading-relaxed">{error}</p>
              <div className="pt-2 border-t border-rose-300/20 text-[11px] text-rose-200/85 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Make sure the entire <span className="font-mono">VAULT-MESSAGE-V1</span> block was copied without missing characters and that you entered the exact passphrase.
                </span>
              </div>
            </div>
          ) : !result ? (
            <div className="rounded-2xl border vault-inset px-6 py-16 text-center space-y-3">
              <div className="flex justify-center">
                <GlassTile tone="teal" size="lg">
                  <Unlock className="w-5 h-5" strokeWidth={2} />
                </GlassTile>
              </div>
              <p className="text-sm font-medium text-white">Ready to decrypt</p>
              <p className="text-xs text-slate-300/75 max-w-sm mx-auto leading-relaxed">
                Paste the encrypted message from WhatsApp on the left, enter the passphrase, and click <strong>Decrypt Message</strong> to verify integrity and reveal the exact message.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 rounded-2xl border vault-inset divide-x divide-y sm:divide-y-0 divide-white/10 font-mono tabular-nums overflow-hidden">
                <div className="p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-sans">
                    Integrity
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-emerald-300 font-sans">
                    Authenticated
                  </span>
                </div>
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
                    Size
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-white">
                    {result.metadata.plaintextBytes.toLocaleString()} B
                  </span>
                </div>
                <div className="p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-sans">
                    Time
                  </span>
                  <span className="mt-1 block text-xs font-semibold text-cyan-200">
                    {result.metadata.durationMs} ms
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border vault-inset p-4 space-y-2">
                <span className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold block">
                  Original Plaintext Message
                </span>
                <pre
                  id="decrypted-text-message-box"
                  className="text-sm font-sans text-white whitespace-pre-wrap break-words max-h-[340px] overflow-y-auto leading-relaxed"
                >
                  {result.plaintext}
                </pre>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  id="copy-decrypted-message-btn"
                  type="button"
                  onClick={handleCopyPlaintext}
                  className="rounded-xl py-2 px-4 vault-glass-btn-blue text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copied ? "Copied" : "Copy Message"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadPlaintext}
                  className="rounded-xl py-2 px-4 vault-glass-btn text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save .txt</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
