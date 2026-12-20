import { useState } from "react";
import { supabase } from "../supbaseClient";

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];

const drops = Array.from({ length: 18 }, (_, i) => ({
  "--s": `${18 + ((i * 13) % 48)}px`,
  "--x": `${(i * 5.8 + 2) % 98}%`,
  "--t": `${10 + (i % 6) * 2.8}s`,
  "--d": `-${i * 1.7}s`,
  "--o": `${0.1 + (i % 4) * 0.045}`,
  "--drift": `${i % 2 === 0 ? 18 : -18}px`,
}));

const particles = Array.from({ length: 22 }, (_, i) => ({
  "--px": `${(i * 4.7 + 1) % 99}%`,
  "--py": `${(i * 9.3 + 4) % 96}%`,
  "--ps": `${3 + (i % 4) * 2}px`,
  "--pt": `${4 + (i % 5) * 1.4}s`,
  "--pd": `-${i * 0.6}s`,
}));

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.27a12 12 0 0 0 0 10.8l4.01-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75z"
      />
    </svg>
  );
}

export default function AuthPortal() {
  const [portal, setPortal] = useState("user"); // 'user' | 'hospital'
  const [mode, setMode] = useState("signin"); // 'signin' | 'signup'
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const [form, setForm] = useState({
    email: "",
    password: "",
    full_name: "",
    phone: "",
    area: "",
    is_donor: true,
    blood_group: "O+",
    hospital_name: "",
  });

  const update = (key, val) => setForm((prev) => ({ ...prev, [key]: val }));

  const switchPortal = (next) => {
    setPortal(next);
    setError("");
    setInfo("");
  };

  const switchMode = (next) => {
    setMode(next);
    setError("");
    setInfo("");
  };

  const handleGoogleSignIn = async () => {
    setError("");
    setInfo("");
    setGoogleLoading(true);
    try {
      try {
        window.localStorage.setItem("bb_pending_portal", portal);
      } catch {
        // ignore storage errors
      }
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (oauthErr) throw oauthErr;
    } catch (err) {
      setError(err.message || "Google sign-in could not be started.");
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setInfo("");

    const email = form.email.trim();
    const password = form.password;

    try {
      if (mode === "signup") {
        const displayName =
          portal === "hospital"
            ? form.hospital_name.trim()
            : form.full_name.trim();
        const roleValue =
          portal === "hospital"
            ? "hospital"
            : form.is_donor
            ? "donor"
            : "attender";

        const { data, error: signUpErr } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: displayName,
              role: roleValue,
              phone: form.phone.trim(),
              area: form.area.trim(),
              is_donor: portal === "user" ? form.is_donor : false,
              blood_group:
                portal === "user" && form.is_donor ? form.blood_group : null,
              hospital_name:
                portal === "hospital" ? form.hospital_name.trim() : null,
            },
          },
        });
        if (signUpErr) throw signUpErr;

        // If a session is immediately active (email confirmation disabled), upsert profile now
        if (data?.user && data?.session) {
          const { error: upsertErr } = await supabase.from("profiles").upsert(
            {
              id: data.user.id,
              role: roleValue,
              full_name: displayName,
              phone: form.phone.trim(),
              area: form.area.trim(),
              is_donor: portal === "user" ? form.is_donor : false,
              blood_group:
                portal === "user" && form.is_donor ? form.blood_group : null,
              hospital_name:
                portal === "hospital" ? form.hospital_name.trim() : null,
            },
            { onConflict: "id" }
          );
          if (upsertErr) {
            console.warn("Profile upsert note:", upsertErr.message);
          }
        } else if (data?.user) {
          setInfo(
            "Account created! Please check your email to confirm your address, then sign in."
          );
          setMode("signin");
        }
      } else {
        const { data, error: signInErr } =
          await supabase.auth.signInWithPassword({ email, password });
        if (signInErr) throw signInErr;

        if (data?.user) {
          const { data: prof } = await supabase
            .from("profiles")
            .select("role")
            .eq("id", data.user.id)
            .maybeSingle();

          const isHospitalAccount = prof?.role === "hospital";
          if (prof?.role && isHospitalAccount !== (portal === "hospital")) {
            await supabase.auth.signOut();
            throw new Error(
              isHospitalAccount
                ? "This is a Hospital Staff account. Please switch to the 'Hospital Staff' tab."
                : "This is a Patient / Donor account. Please switch to the 'Patient / Donor' tab."
            );
          }
        }
      }
    } catch (err) {
      setError(err.message || "Authentication failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rd-auth">
      {/* Animated Background Layers */}
      <div className="rd-fx-orbs" aria-hidden="true">
        <span className="orb orb-1" />
        <span className="orb orb-2" />
        <span className="orb orb-3" />
      </div>

      {/* Subtle ECG Heartbeat Line */}
      <svg
        className="rd-ecg"
        viewBox="0 0 1200 180"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M0 95 L220 95 L260 95 L285 68 L310 122 L338 22 L368 158 L398 76 L422 95 L610 95 L650 95 L675 72 L700 118 L726 30 L754 150 L784 80 L808 95 L1200 95"
          fill="none"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {/* Twinkling Floating Particles */}
      <div className="rd-particles" aria-hidden="true">
        {particles.map((p, i) => (
          <b key={i} style={p} />
        ))}
      </div>

      {/* Rising Translucent Blood Drops */}
      <div className="rd-fx" aria-hidden="true">
        {drops.map((s, i) => (
          <i key={i} style={s} />
        ))}
      </div>

      {/* Split Layout Container */}
      <div className="bb-auth-grid">
        {/* Left Hero Column */}
        <section className="bb-auth-hero">
          <div className="bb-logo-row">
            <div className="bb-drop-halo">
              <span className="rd-drop big" />
            </div>
          </div>

          <span className="bb-hero-badge">Verified Blood Coordination</span>
          <h1>
            Blood<span>Bridge</span>
          </h1>
          <p className="bb-hero-sub">
            Connecting blood donors, patients, attenders, and hospitals in one
            trusted real-time platform.
          </p>

          <ul className="bb-hero-points">
            <li>
              <span className="pt-dot" />
              <div>
                <strong>Patient &amp; Donor Dashboards</strong>
                <small>Create requests, track units &amp; manage external donors</small>
              </div>
            </li>
            <li>
              <span className="pt-dot" />
              <div>
                <strong>Hospital Verification Portal</strong>
                <small>Confirm arrivals, verify outcomes &amp; auto-update needs</small>
              </div>
            </li>
            <li>
              <span className="pt-dot" />
              <div>
                <strong>Real-Time Private Chat</strong>
                <small>Instant messaging with live presence &amp; quick replies</small>
              </div>
            </li>
          </ul>
        </section>

        {/* Right Auth Card */}
        <section className="bb-auth-card">
          <div className="bb-auth-card-head">
            <h2>{mode === "signin" ? "Welcome back" : "Create your account"}</h2>
            <p className="bb-mu">
              {portal === "user"
                ? "Sign in to request blood, donate, or chat in real time."
                : "Access the hospital arrival & donation verification portal."}
            </p>
          </div>

          {/* Portal Switcher */}
          <div className="bb-tabs" role="tablist" aria-label="Account portal">
            <button
              type="button"
              role="tab"
              aria-selected={portal === "user"}
              className={portal === "user" ? "on" : ""}
              onClick={() => switchPortal("user")}
            >
              Patient / Donor
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={portal === "hospital"}
              className={portal === "hospital" ? "on" : ""}
              onClick={() => switchPortal("hospital")}
            >
              Hospital Staff
            </button>
          </div>

          {/* Mode Switcher */}
          <div className="bb-mode-row">
            <button
              type="button"
              className={`bb-mode-btn ${mode === "signin" ? "on" : ""}`}
              onClick={() => switchMode("signin")}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`bb-mode-btn ${mode === "signup" ? "on" : ""}`}
              onClick={() => switchMode("signup")}
            >
              Sign Up
            </button>
          </div>

          {error && (
            <div className="bb-msg-err" role="alert">
              {error}
            </div>
          )}
          {info && (
            <div className="bb-msg-ok" role="status">
              {info}
            </div>
          )}

          {/* Google Sign-In */}
          <button
            type="button"
            className="bb-google-btn"
            onClick={handleGoogleSignIn}
            disabled={googleLoading || loading}
          >
            <GoogleIcon />
            <span>
              {googleLoading
                ? "Redirecting to Google..."
                : `Continue with Google${
                    portal === "hospital" ? " (Hospital)" : ""
                  }`}
            </span>
          </button>

          <div className="bb-divider">
            <span>or continue with email</span>
          </div>

          <form className="bb-form" onSubmit={handleSubmit}>
            {mode === "signup" && portal === "user" && (
              <>
                <label className="bb-lbl">
                  Full Name
                  <input
                    className="bb-in"
                    required
                    autoComplete="name"
                    placeholder="e.g. Aarav Sharma"
                    value={form.full_name}
                    onChange={(e) => update("full_name", e.target.value)}
                  />
                </label>

                <div className="bb-row2">
                  <label className="bb-lbl">
                    Phone Number
                    <input
                      className="bb-in"
                      required
                      type="tel"
                      autoComplete="tel"
                      placeholder="10-digit mobile"
                      value={form.phone}
                      onChange={(e) => update("phone", e.target.value)}
                    />
                  </label>
                  <label className="bb-lbl">
                    Area / Locality
                    <input
                      className="bb-in"
                      required
                      placeholder="e.g. Indiranagar"
                      value={form.area}
                      onChange={(e) => update("area", e.target.value)}
                    />
                  </label>
                </div>

                <label className="bb-check">
                  <input
                    type="checkbox"
                    checked={form.is_donor}
                    onChange={(e) => update("is_donor", e.target.checked)}
                  />
                  Register me as a Blood Donor too
                </label>

                {form.is_donor && (
                  <label className="bb-lbl">
                    Your Blood Group
                    <select
                      className="bb-in"
                      value={form.blood_group}
                      onChange={(e) => update("blood_group", e.target.value)}
                    >
                      {BLOOD_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}

            {mode === "signup" && portal === "hospital" && (
              <>
                <label className="bb-lbl">
                  Hospital / Blood Bank Name
                  <input
                    className="bb-in"
                    required
                    placeholder="e.g. Manipal Hospital, Old Airport Rd"
                    value={form.hospital_name}
                    onChange={(e) => update("hospital_name", e.target.value)}
                  />
                </label>

                <div className="bb-row2">
                  <label className="bb-lbl">
                    Blood Bank Desk Phone
                    <input
                      className="bb-in"
                      required
                      type="tel"
                      placeholder="Desk number"
                      value={form.phone}
                      onChange={(e) => update("phone", e.target.value)}
                    />
                  </label>
                  <label className="bb-lbl">
                    Area / Locality
                    <input
                      className="bb-in"
                      required
                      placeholder="e.g. Old Airport Rd"
                      value={form.area}
                      onChange={(e) => update("area", e.target.value)}
                    />
                  </label>
                </div>
              </>
            )}

            <label className="bb-lbl">
              Email Address
              <input
                className="bb-in"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
                value={form.email}
                onChange={(e) => update("email", e.target.value)}
              />
            </label>

            <label className="bb-lbl">
              Password
              <div className="bb-pw-wrap">
                <input
                  className="bb-in"
                  type={showPw ? "text" : "password"}
                  required
                  minLength={6}
                  autoComplete={
                    mode === "signin" ? "current-password" : "new-password"
                  }
                  placeholder="At least 6 characters"
                  value={form.password}
                  onChange={(e) => update("password", e.target.value)}
                />
                <button
                  type="button"
                  className="bb-pw-toggle"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? "Hide password" : "Show password"}
                >
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
            </label>

            <button
              type="submit"
              className="rd-btn w"
              disabled={loading || googleLoading}
            >
              {loading
                ? "Please wait..."
                : mode === "signin"
                ? `Sign in as ${
                    portal === "hospital" ? "Hospital Staff" : "Patient / Donor"
                  }`
                : `Create ${
                    portal === "hospital" ? "Hospital" : "BloodBridge"
                  } Account`}
            </button>
          </form>

          <p className="bb-auth-foot">
            {mode === "signin" ? "New to BloodBridge? " : "Already have an account? "}
            <button
              type="button"
              className="bb-link-btn"
              onClick={() => switchMode(mode === "signin" ? "signup" : "signin")}
            >
              {mode === "signin" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </section>
      </div>
    </div>
  );
}
