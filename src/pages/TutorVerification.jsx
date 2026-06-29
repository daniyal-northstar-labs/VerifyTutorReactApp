import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";

/**
 * Tutor phone-verification (KYC) flow.
 * Self-contained: just React + Tailwind. No external state libraries.
 *
 * Reads the tutor id from /verify/:tutorId or ?tutorId=...
 * All requests/responses are JSON in snake_case.
 */

const API_BASE = import.meta.env.DEV ? "" : "https://api.siksha360.in/api/shiksha360-discovery";



// Pull a human-readable message out of an error body ({ message } per API).
async function readError(res) {
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, message: body.message || body.detail || "" };
}

export default function TutorVerification() {
  const navigate = useNavigate();
  const { tutorId: routeTutorId } = useParams();
  const location = useLocation();

  const queryTutorId = new URLSearchParams(location.search).get("tutorId");
  const currentId = routeTutorId || queryTutorId || "";

  const [step, setStep] = useState("loading"); // loading | enter_id | landing | otp | success | already_verified | error
  const [info, setInfo] = useState(null);
  const [consent, setConsent] = useState(false);

  const [digitRequired, setDigitRequired] = useState(6);
  const [otp, setOtp] = useState([]);
  const [otpLabel, setOtpLabel] = useState("");
  const [remaining, setRemaining] = useState(0);

  const [genLoading, setGenLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);

  const [otpError, setOtpError] = useState("");
  const [landingError, setLandingError] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [enteredId, setEnteredId] = useState("");

  const tutorId = useRef("");
  const otpRefs = useRef([]);
  const timerRef = useRef(null);

  // ── step 1: fetch tutor info ──────────────────────────────
  const fetchInfo = useCallback(async () => {
    const id = tutorId.current;
    if (!id) {
      setStep("enter_id");
      return;
    }
    setStep("loading");
    try {
      const res = await fetch(`${API_BASE}/auth/v1/tutor-kyc/${encodeURIComponent(id)}/info`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        const { status, message } = await readError(res);
        setErrorMsg(
          status === 404
            ? "This verification link is invalid or expired."
            : message || "We couldn't load this invite. Please try again."
        );
        setStep("error");
        return;
      }
      const data = await res.json();
      setInfo(data);
      setStep(data.kyc_done ? "already_verified" : "landing");
    } catch {
      setErrorMsg("We couldn't reach the server. Check your connection and try again.");
      setStep("error");
    }
  }, []);

  useEffect(() => {
    tutorId.current = currentId;
    fetchInfo();
    return () => clearInterval(timerRef.current);
  }, [currentId, fetchInfo]);

  const handleEnterIdSubmit = () => {
    const trimmed = enteredId.trim();
    if (!trimmed) return;
    tutorId.current = trimmed;
    navigate(`/verify/${encodeURIComponent(trimmed)}`);
  };

  // ── countdown for the OTP screen ──────────────────────────
  const startTimer = useCallback((seconds) => {
    clearInterval(timerRef.current);
    setRemaining(seconds);
    timerRef.current = setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) {
          clearInterval(timerRef.current);
          return 0;
        }
        return r - 1;
      });
    }, 1000);
  }, []);

  // ── step 2: generate / resend OTP ─────────────────────────
  const requestOtp = useCallback(
    async (isResend) => {
      if (isResend) {
        setResendLoading(true);
        setOtpError("");
      } else {
        setGenLoading(true);
        setLandingError("");
      }
      try {
        // dedicated resend endpoint when re-sending; generate-otp for the first send
        const endpoint = isResend ? "resend-otp" : "generate-otp";
        const res = await fetch(`${API_BASE}/auth/v1/tutor-kyc/${endpoint}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ tutor_id: tutorId.current }),
        });
        if (!res.ok) {
          const { message } = await readError(res);
          const msg = message || "We couldn't send the code. Please try again.";
          if (isResend) {
            setResendLoading(false);
            setOtpError(msg);
          } else {
            setGenLoading(false);
            setLandingError(msg);
          }
          return;
        }
        const resp = await res.json();
        const digits = resp.digit_required || 6;
        setDigitRequired(digits);
        setOtp(new Array(digits).fill(""));
        setOtpLabel(resp.label || "");
        setOtpError("");
        setLandingError("");
        setGenLoading(false);
        setResendLoading(false);
        setStep("otp");
        startTimer(resp.valid_for || 0);
        setTimeout(() => otpRefs.current[0]?.focus(), 60);
      } catch {
        const msg = "We couldn't reach the server. Please try again.";
        if (isResend) {
          setResendLoading(false);
          setOtpError(msg);
        } else {
          setGenLoading(false);
          setLandingError(msg);
        }
      }
    },
    [startTimer]
  );

  // ── step 3: verify OTP ────────────────────────────────────
  const submitOtp = useCallback(async () => {
    const code = otp.join("");
    if (code.length !== digitRequired) return;
    setVerifyLoading(true);
    setOtpError("");
    try {
      const res = await fetch(`${API_BASE}/auth/v1/tutor-kyc/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ user_id: tutorId.current, otp: code }),
      });
      if (!res.ok) {
        const { status, message } = await readError(res);
        if (status === 409) {
          clearInterval(timerRef.current);
          setVerifyLoading(false);
          setStep("already_verified");
          return;
        }
        setVerifyLoading(false);
        setOtpError(message || "That code didn't work. Please try again.");
        return;
      }
      const resp = await res.json();
      setVerifyLoading(false);
      if (resp.verified) {
        clearInterval(timerRef.current);
        setStep("success");
      } else {
        setOtpError("That code didn't work. Please try again.");
      }
    } catch {
      setVerifyLoading(false);
      setOtpError("We couldn't reach the server. Please try again.");
    }
  }, [otp, digitRequired]);

  // ── OTP input behaviour ───────────────────────────────────
  const handleOtpChange = (i, raw) => {
    const d = String(raw).replace(/\D/g, "");
    setOtp((prev) => {
      const next = prev.slice();
      next[i] = d === "" ? "" : d[d.length - 1];
      return next;
    });
    setOtpError("");
    if (d !== "" && i < digitRequired - 1) otpRefs.current[i + 1]?.focus();
  };
  const handleOtpKeyDown = (i, e) => {
    if (e.key === "Backspace" && !otp[i] && i > 0) otpRefs.current[i - 1]?.focus();
    else if (e.key === "ArrowLeft" && i > 0) otpRefs.current[i - 1]?.focus();
    else if (e.key === "ArrowRight" && i < digitRequired - 1) otpRefs.current[i + 1]?.focus();
  };
  const handleOtpPaste = (i, e) => {
    e.preventDefault();
    const text = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, digitRequired);
    if (!text) return;
    setOtp(() => {
      const next = new Array(digitRequired).fill("");
      for (let k = 0; k < text.length; k++) next[k] = text[k];
      return next;
    });
    setOtpError("");
    otpRefs.current[Math.min(text.length, digitRequired - 1)]?.focus();
  };

  // ── derived ───────────────────────────────────────────────
  const t = info?.tutor || {};
  const inv = info?.invited_by || {};
  const inviterInitials =
    (inv.full_name || "")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "—";
  const tutorName = `${t.first_name || ""} ${t.last_name || ""}`.trim();
  const timerText = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const canVerify = otp.join("").length === digitRequired;

  const Spinner = ({ light }) => (
    <span
      className={`block h-4 w-4 animate-spin rounded-full border-2 ${
        light ? "border-white/40 border-t-white" : "border-neutral-200 border-t-neutral-900"
      }`}
    />
  );

  const PrimaryButton = ({ disabled, onClick, loading, children }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-[54px] w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-neutral-900 to-neutral-800 text-sm font-semibold text-white shadow-lg transition disabled:cursor-not-allowed disabled:bg-neutral-300 disabled:from-neutral-300 disabled:to-neutral-300 disabled:shadow-none"
    >
      {loading ? <Spinner light /> : children}
    </button>
  );

  return (
    <div className="flex min-h-screen flex-col items-center bg-neutral-50 px-4 py-6 font-sans text-neutral-900 antialiased">
      <div className="my-auto w-full max-w-[412px]">
        {/* brand */}
        <div className="mb-4 flex items-center justify-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-neutral-900 text-[13px] font-bold text-white">
            S
          </span>
          <span className="text-sm font-semibold tracking-tight">Siksha360</span>
        </div>

        <div className="rounded-3xl border border-neutral-200 bg-white p-6 shadow-sm">
          {/* ░ LOADING ░ */}
          {step === "loading" && (
            <div className="flex flex-col items-center gap-4 py-14">
              <span className="block h-9 w-9 animate-spin rounded-full border-[3px] border-neutral-200 border-t-neutral-900" />
              <p className="text-xs font-medium text-neutral-400">loading your invite…</p>
            </div>
          )}

          {/* ░ ENTER ID ░ */}
          {step === "enter_id" && (
            <div>
              <div className="mb-6 flex flex-col items-center gap-2 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#141414" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 3h6v6" />
                    <path d="M10 14 21 3" />
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  </svg>
                </span>
                <h1 className="mt-1 text-xl font-semibold tracking-tight">Enter your verification ID</h1>
                <p className="max-w-[282px] text-xs font-medium leading-[18px] text-neutral-400">
                  Please enter the unique ID sent in your tutor invite to start onboarding.
                </p>
              </div>

              <div className="mb-5">
                <input
                  type="text"
                  placeholder="e.g. 6b9367a3-c175-4f9e-91e2-8a7026f00d76"
                  value={enteredId}
                  onChange={(e) => {
                    setEnteredId(e.target.value);
                    setLandingError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleEnterIdSubmit();
                  }}
                  className="w-full px-4 h-[54px] rounded-2xl bg-neutral-100 text-sm font-semibold text-neutral-900 border border-transparent outline-none focus:bg-white focus:border-neutral-900 transition"
                />
              </div>

              {landingError && <p className="mb-3 text-center text-xs font-semibold text-red-500">{landingError}</p>}

              <PrimaryButton disabled={!enteredId.trim()} onClick={handleEnterIdSubmit}>
                Continue
              </PrimaryButton>
            </div>
          )}

          {/* ░ LANDING ░ */}
          {step === "landing" && (
            <div>
              <div className="mb-6 flex flex-col items-center gap-2 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#141414" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2 8 L12 3 L22 8 L12 13 Z" />
                    <path d="M6 10.5 V15 C6 15 8.5 17 12 17 C15.5 17 18 15 18 15 V10.5" />
                    <path d="M22 8 V13.5" />
                  </svg>
                </span>
                <h1 className="mt-1 text-xl font-semibold tracking-tight">You&apos;ve been invited as a tutor</h1>
                <p className="max-w-[282px] text-xs font-medium leading-[18px] text-neutral-400">
                  review your details and verify your phone to join Siksha360.
                </p>
              </div>

              {/* inviter */}
              <div className="mb-6 flex items-center gap-3 rounded-2xl bg-neutral-100 px-3.5 py-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-neutral-900 text-sm font-semibold text-white">
                  {inviterInitials}
                </span>
                <div className="min-w-0">
                  <p className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">added by</p>
                  <p className="truncate text-[15px] font-semibold">{inv.full_name}</p>
                  <p className="text-xs font-medium text-neutral-400">{inv.masked_mobile}</p>
                </div>
              </div>

              {/* your details */}
              <div className="mb-6">
                <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">your details</p>
                <div className="mt-2.5 divide-y divide-neutral-100 overflow-hidden rounded-2xl border border-neutral-100">
                  <Row label="Name" value={tutorName} />
                  <Row label="Mobile" value={t.masked_mobile} mono />
                  <Row label="Email" value={t.email} truncate />
                  {t.masked_pan && <Row label="PAN" value={t.masked_pan} mono />}
                  {t.address && <Row label="Address" value={t.address} align="start" />}
                </div>
              </div>

              {/* subjects */}
              {Array.isArray(t.subjects) && t.subjects.length > 0 && (
                <div className="mb-6">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">subjects</p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {t.subjects.map((s) => (
                      <span key={s} className="rounded-full bg-neutral-100 px-3.5 py-1.5 text-xs font-semibold text-neutral-700">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* consent */}
              <div className="mb-4 rounded-2xl border border-neutral-100 bg-neutral-50 p-3.5">
                <p className="text-xs font-medium leading-[18px] text-neutral-600">
                  by verifying, you agree to be added as a tutor on Siksha360 and consent to phone verification and
                  processing of your details for onboarding.
                </p>
                <button
                  type="button"
                  onClick={() => setConsent((c) => !c)}
                  className="mt-3 flex w-full items-start gap-2.5 text-left"
                >
                  {consent ? (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-neutral-900">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path d="M2.5 6.2 L5 8.6 L9.6 3.4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  ) : (
                    <span className="h-5 w-5 shrink-0 rounded-md border-[1.5px] border-neutral-300 bg-white" />
                  )}
                  <span className="text-xs font-semibold leading-[18px]">I have read and agree to the consent above</span>
                </button>
              </div>

              {landingError && <p className="mb-3 text-center text-xs font-semibold text-red-500">{landingError}</p>}

              <PrimaryButton disabled={!consent || genLoading} loading={genLoading} onClick={() => requestOtp(false)}>
                Generate OTP
              </PrimaryButton>
            </div>
          )}

          {/* ░ OTP ░ */}
          {step === "otp" && (
            <div>
              <button
                type="button"
                onClick={() => {
                  clearInterval(timerRef.current);
                  setOtpError("");
                  setStep("landing");
                }}
                className="mb-3.5 flex items-center gap-1 text-xs font-semibold text-neutral-400"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 5 L8 12 L15 19" />
                </svg>
                back
              </button>

              <div className="mb-6 flex flex-col items-center gap-2 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#141414" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
                    <path d="M10.5 18.5 h3" />
                  </svg>
                </span>
                <h1 className="mt-1 text-xl font-semibold tracking-tight">Verify your phone</h1>
                <p className="text-xs font-medium text-neutral-400">
                  We sent a code to <span className="font-mono font-bold text-neutral-900">{otpLabel}</span>
                </p>
              </div>

              <div className="mb-3.5 flex w-full gap-2">
                {Array.from({ length: digitRequired }).map((_, i) => (
                  <input
                    key={i}
                    ref={(el) => (otpRefs.current[i] = el)}
                    value={otp[i] || ""}
                    inputMode="numeric"
                    autoComplete={i === 0 ? "one-time-code" : "off"}
                    maxLength={1}
                    onChange={(e) => handleOtpChange(i, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(i, e)}
                    onPaste={(e) => handleOtpPaste(i, e)}
                    className={`h-[54px] min-w-0 max-w-[52px] flex-1 rounded-[14px] bg-neutral-100 text-center text-[22px] font-semibold text-neutral-900 outline-none transition focus:border-neutral-900 focus:bg-white ${
                      otpError ? "border-[1.5px] border-red-500" : "border-[1.5px] border-transparent"
                    }`}
                  />
                ))}
              </div>

              {otpError && <p className="mb-3.5 text-center text-xs font-semibold text-red-500">{otpError}</p>}

              <div className="mb-5 flex min-h-[18px] items-center justify-center">
                {remaining <= 0 ? (
                  <button
                    type="button"
                    onClick={() => requestOtp(true)}
                    disabled={resendLoading}
                    className="text-[13px] font-semibold text-blue-600"
                  >
                    {resendLoading ? "sending…" : "Resend OTP"}
                  </button>
                ) : (
                  <p className="text-xs font-medium text-neutral-400">
                    resend code in <span className="font-mono font-semibold text-neutral-900">{timerText}</span>
                  </p>
                )}
              </div>

              <PrimaryButton disabled={!canVerify || verifyLoading} loading={verifyLoading} onClick={submitOtp}>
                Verify
              </PrimaryButton>
            </div>
          )}

          {/* ░ SUCCESS ░ */}
          {step === "success" && (
            <div className="flex flex-col items-center gap-3.5 py-9 text-center">
              <span className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-green-500">
                <svg width="36" height="36" viewBox="0 0 34 34" fill="none">
                  <path d="M9 17.5 L14.5 23 L25 11" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <h1 className="mt-1 text-xl font-semibold">Phone verified successfully</h1>
              <p className="max-w-[260px] text-xs font-medium leading-[18px] text-neutral-400">
                your number is verified. you&apos;re all set as a tutor on Siksha360.
              </p>
            </div>
          )}

          {/* ░ ALREADY VERIFIED ░ */}
          {step === "already_verified" && (
            <div className="flex flex-col items-center gap-3.5 py-9 text-center">
              <span className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-neutral-900">
                <svg width="34" height="34" viewBox="0 0 34 34" fill="none">
                  <path d="M9 17.5 L14.5 23 L25 11" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <h1 className="mt-1 text-xl font-semibold">This tutor is already verified</h1>
              <p className="max-w-[264px] text-xs font-medium leading-[18px] text-neutral-400">
                this phone number has already completed verification. nothing more to do here.
              </p>
            </div>
          )}

          {/* ░ ERROR ░ */}
          {step === "error" && (
            <div className="flex flex-col items-center gap-3.5 py-9 text-center">
              <span className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-red-500">
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M12 7 V13.5" />
                  <path d="M12 17.2 v.01" />
                </svg>
              </span>
              <h1 className="mt-1 text-xl font-semibold">We hit a snag</h1>
              <p className="max-w-[280px] text-[13px] font-medium leading-[19px] text-neutral-400">{errorMsg}</p>
              <button
                type="button"
                onClick={fetchInfo}
                className="mt-1.5 h-12 rounded-full border border-neutral-300 bg-white px-5.5 text-[13px] font-semibold text-neutral-900"
              >
                Try again
              </button>
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center justify-center gap-1.5">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#B6B6B6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11 V8 a4 4 0 0 1 8 0 v3" />
          </svg>
          <span className="text-[10px] font-medium text-neutral-400">Secured by Siksha360</span>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, mono, truncate, align = "center" }) {
  return (
    <div className={`flex items-${align === "start" ? "start" : "center"} justify-between gap-4 px-3.5 py-3`}>
      <span className="shrink-0 text-xs font-medium text-neutral-400">{label}</span>
      <span
        className={`text-right text-[13px] font-semibold text-neutral-900 ${mono ? "font-mono" : ""} ${
          truncate ? "min-w-0 truncate" : ""
        }`}
      >
        {value}
      </span>
    </div>
  );
}
