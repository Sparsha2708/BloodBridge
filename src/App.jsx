import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supbaseClient.js";
import AuthPortal from "./AuthPortal.jsx";
import UserPortal from "./UserPortal.jsx";
import ChatApp from "./ChatApp.jsx";
import TrustRewardsHub from "./TrustRewardsHub.jsx";
import HospitalDashboard from "./components/HospitalDashboard.jsx";
import HospitalGuard from "./components/HospitalGuard.jsx";
import ConfirmArrivalModal from "./components/ConfirmArrivalModal.jsx";
import VerifyOutcomeModal from "./components/VerifyOutcomeModal.jsx";
import CloseRequestModal from "./components/CloseRequestModal.jsx";
import {
  fetchHospitalData,
  confirmDonorArrival,
  verifyDonationOutcome,
  closeBloodRequest,
} from "./services/hospitalService.js";
import { ROLES, isHospitalUser, updateUserRole } from "./services/authService.js";
import "./chat.css";

function HospitalSettingsModal({ isOpen, profile, onClose, onSave }) {
  const [hospitalName, setHospitalName] = useState(
    profile?.hospital_name || "Manipal Hospital, Old Airport Rd"
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (isOpen) {
      setHospitalName(
        profile?.hospital_name || "Manipal Hospital, Old Airport Rd"
      );
      setErr("");
    }
  }, [isOpen, profile?.hospital_name]);

  if (!isOpen) return null;

  const submit = async (e) => {
    e.preventDefault();
    const cleaned = hospitalName.trim();
    if (!cleaned) {
      setErr("Please enter a hospital name or ALL.");
      return;
    }
    try {
      setSaving(true);
      setErr("");
      await onSave(cleaned);
      onClose();
    } catch (error) {
      setErr(error.message || "Could not update hospital affiliation.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(15, 27, 51, 0.7)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        zIndex: 9999,
      }}
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={submit}
        className="bb-card"
        style={{ maxWidth: "460px", width: "100%", display: "grid", gap: "14px" }}
      >
        <h3 style={{ margin: 0, fontSize: "18px", fontWeight: 800 }}>
          Hospital Affiliation Settings
        </h3>
        <p className="bb-mu" style={{ margin: 0 }}>
          Enter your exact hospital name to filter blood requests, or use{" "}
          <code>ALL</code> to monitor all hospitals in BloodBridge.
        </p>

        {err && <div className="bb-msg-err">{err}</div>}

        <label className="bb-lbl">
          Hospital Name
          <input
            className="bb-in"
            value={hospitalName}
            onChange={(e) => setHospitalName(e.target.value)}
            placeholder="e.g. Manipal Hospital, Old Airport Rd or ALL"
          />
        </label>

        <div className="bb-actions" style={{ justifyContent: "space-between" }}>
          <button
            type="button"
            className="bb-btn-ghost"
            onClick={() => setHospitalName("ALL")}
          >
            View ALL Hospitals
          </button>
          <div className="bb-actions">
            <button
              type="button"
              className="rd-btn sm rd-btn-outline"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="rd-btn sm" disabled={saving}>
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  // 'user' = Patient/Donor/Chat Portal | 'hospital' = Hospital Dashboard | 'hospital-chat' = Hospital Chat | 'trust' = Trust, Rewards & Notifications
  const [portalView, setPortalView] = useState("user");

  // Hospital module state
  const [hospitalData, setHospitalData] = useState(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState("");
  const [arrivalModalDonor, setArrivalModalDonor] = useState(null);
  const [verifyModalDonor, setVerifyModalDonor] = useState(null);
  const [closeModalRequest, setCloseModalRequest] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const loadProfile = useCallback(async (userId, metadata = null) => {
    if (!userId) {
      setProfile(null);
      return null;
    }
    setLoadingProfile(true);
    try {
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      const resolved =
        data || {
          id: userId,
          full_name: metadata?.full_name || metadata?.name || "BloodBridge User",
          role: metadata?.role || ROLES.DONOR,
          hospital_name: metadata?.hospital_name || null,
          is_donor: Boolean(metadata?.is_donor),
          blood_group: metadata?.blood_group || null,
          area: metadata?.area || null,
          phone: metadata?.phone || null,
          is_available: true,
        };

      setProfile(resolved);

      // Respect pending portal intent saved right before Google OAuth redirect
      let pendingPortal = null;
      try {
        pendingPortal = window.localStorage.getItem("bb_pending_portal");
        if (pendingPortal) window.localStorage.removeItem("bb_pending_portal");
      } catch {
        // ignore storage errors
      }

      if (pendingPortal === "hospital" || resolved.role === ROLES.HOSPITAL) {
        setPortalView("hospital");
      } else {
        setPortalView("user");
      }

      return resolved;
    } catch {
      const fallback = {
        id: userId,
        full_name: metadata?.full_name || "BloodBridge User",
        role: ROLES.DONOR,
        is_donor: false,
        is_available: true,
      };
      setProfile(fallback);
      return fallback;
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      if (s?.user?.id) {
        loadProfile(s.user.id, s.user.user_metadata);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      if (s?.user?.id) {
        loadProfile(s.user.id, s.user.user_metadata);
      } else {
        setProfile(null);
        setHospitalData(null);
        setPortalView("user");
      }
    });

    return () => subscription.unsubscribe();
  }, [loadProfile]);

  const loadHospitalData = useCallback(async () => {
    try {
      setLoadingData(true);
      setDataError("");
      const hospitalName = profile?.hospital_name || null;
      const result = await fetchHospitalData(hospitalName);
      setHospitalData(result);
    } catch (err) {
      setDataError(err.message || "Failed to load hospital records.");
    } finally {
      setLoadingData(false);
    }
  }, [profile?.hospital_name]);

  useEffect(() => {
    if (!session || portalView !== "hospital") return;
    loadHospitalData();

    const ch = supabase
      .channel("hospital-live:" + session.user.id)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "blood_requests" },
        loadHospitalData
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "donor_verifications" },
        loadHospitalData
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "conversations" },
        loadHospitalData
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "request_donors" },
        loadHospitalData
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [session, portalView, loadHospitalData]);

  const signOut = () => {
    supabase.auth.signOut().catch(() => {});
    setSession(null);
    setProfile(null);
    setHospitalData(null);
    setPortalView("user");
  };

  const handleAuthorizeHospital = async (hospitalName) => {
    if (!session?.user?.id) return;
    const updated = await updateUserRole(
      session.user.id,
      ROLES.HOSPITAL,
      hospitalName
    );
    setProfile((prev) => ({
      ...prev,
      ...updated,
      role: ROLES.HOSPITAL,
      hospital_name: hospitalName,
    }));
    setPortalView("hospital");
  };

  const handleSaveHospitalSettings = async (hospitalName) => {
    if (!session?.user?.id) return;
    const { error } = await supabase
      .from("profiles")
      .update({ hospital_name: hospitalName })
      .eq("id", session.user.id);
    if (error) throw error;
    setProfile((prev) => ({ ...prev, hospital_name: hospitalName }));
  };

  const handleConfirmArrival = async (requestId, donorId) => {
    await confirmDonorArrival(requestId, donorId);
    await loadHospitalData();
  };

  const handleVerifyOutcome = async (requestId, donorId, outcome, reason) => {
    await verifyDonationOutcome(requestId, donorId, outcome, reason);
    await loadHospitalData();
  };

  const handleCloseRequest = async (requestId, reason) => {
    await closeBloodRequest(requestId, reason);
    await loadHospitalData();
  };

  if (session === undefined || (session && loadingProfile && !profile)) {
    return (
      <div className="bb-splash">
        <div className="bb-drop-halo">
          <span className="rd-drop big" />
        </div>
        <p>Loading BloodBridge...</p>
      </div>
    );
  }

  if (!session) {
    return <AuthPortal />;
  }

  const isHospital = isHospitalUser(profile);

  return (
    <div className="bb-root-frame">
      {/* Unified Slim Workspace Bar */}
      <div className="bb-topbar-switch">
        <div className="bb-topbar-left">
          <span className="bb-topbar-dot" />
          <span>
            Signed in as{" "}
            <strong>{profile?.full_name || session.user.email}</strong>
          </span>
          <span className="bb-role-tag">
            {isHospital ? "Hospital Staff" : profile?.is_donor ? "Donor & Patient" : "Patient / Attender"}
          </span>
        </div>
        <div className="bb-topbar-right">
          <button
            type="button"
            className={`bb-sw-btn ${portalView === "user" ? "on" : ""}`}
            onClick={() => setPortalView("user")}
          >
            Patient &amp; Donor
          </button>
          <button
            type="button"
            className={`bb-sw-btn ${portalView === "hospital" ? "on" : ""}`}
            onClick={() => setPortalView("hospital")}
          >
            Hospital Dashboard
          </button>
          <button
            type="button"
            className={`bb-sw-btn ${portalView === "hospital-chat" ? "on" : ""}`}
            onClick={() => setPortalView("hospital-chat")}
          >
            Live Chat
          </button>
          <button
            type="button"
            className={`bb-sw-btn ${portalView === "trust" ? "on" : ""}`}
            onClick={() => setPortalView("trust")}
          >
            Trust &amp; Rewards
          </button>
        </div>
      </div>

      {/* Active Integrated Module */}
      <div className="bb-root-body">
        {portalView === "hospital" && (
          <div className="bb-scroll-view">
            <HospitalGuard
              session={session}
              profile={profile}
              onSignOut={signOut}
              onAuthorizeHospital={handleAuthorizeHospital}
              onNavigateToUserChat={() => setPortalView("user")}
            >
              <HospitalDashboard
                hospitalName={profile?.hospital_name || "All Hospitals"}
                userProfile={profile}
                data={hospitalData}
                loading={loadingData}
                error={dataError}
                onRefresh={loadHospitalData}
                onSignOut={signOut}
                onOpenChat={() => setPortalView("hospital-chat")}
                onOpenSettings={() => setSettingsOpen(true)}
                onConfirmArrival={(reqId, donorId) => {
                  const item = hospitalData?.expectedDonors?.find(
                    (d) => d.request_id === reqId && d.donor_id === donorId
                  );
                  setArrivalModalDonor(item);
                }}
                onOpenVerifyModal={(donorItem) => setVerifyModalDonor(donorItem)}
                onOpenCloseModal={(reqItem, remaining, verifiedCount) => {
                  setCloseModalRequest({
                    request: reqItem,
                    remaining,
                    verifiedCount,
                  });
                }}
              />

              <ConfirmArrivalModal
                isOpen={Boolean(arrivalModalDonor)}
                donorItem={arrivalModalDonor}
                onClose={() => setArrivalModalDonor(null)}
                onConfirm={handleConfirmArrival}
              />

              <VerifyOutcomeModal
                key={verifyModalDonor?.id || "verify"}
                isOpen={Boolean(verifyModalDonor)}
                donorItem={verifyModalDonor}
                onClose={() => setVerifyModalDonor(null)}
                onVerify={handleVerifyOutcome}
              />

              {closeModalRequest && (
                <CloseRequestModal
                  isOpen={Boolean(closeModalRequest)}
                  requestItem={closeModalRequest.request}
                  remaining={closeModalRequest.remaining}
                  verifiedCount={closeModalRequest.verifiedCount}
                  onClose={() => setCloseModalRequest(null)}
                  onCloseRequest={handleCloseRequest}
                />
              )}

              <HospitalSettingsModal
                isOpen={settingsOpen}
                profile={profile}
                onClose={() => setSettingsOpen(false)}
                onSave={handleSaveHospitalSettings}
              />
            </HospitalGuard>
          </div>
        )}

        {portalView === "hospital-chat" && (
          <ChatApp
            session={session}
            onSignOut={signOut}
            onOpenHospitalPortal={() => setPortalView("hospital")}
          />
        )}

        {portalView === "user" && (
          <UserPortal
            session={session}
            profile={profile}
            onRefreshProfile={() =>
              loadProfile(session.user.id, session.user.user_metadata)
            }
            onSignOut={signOut}
          />
        )}

        {portalView === "trust" && (
          <div className="bb-scroll-view">
            <TrustRewardsHub />
          </div>
        )}
      </div>
    </div>
  );
}
