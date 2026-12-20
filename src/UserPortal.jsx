import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supbaseClient";
import ChatApp from "./ChatApp";
import { calculateRemainingRequirement } from "./services/hospitalService.js";
import DonorTransportPanel from "./components/DonorTransportPanel.jsx";
import RecipientTransportPanel from "./components/RecipientTransportPanel.jsx";
import {
  APPROVAL_STATUSES,
  fetchRateCards,
  fetchTransportRequestsForUser,
  formatCurrency,
} from "./services/transportService.js";

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
const bgLabel = (g) => (g || "?").replace("-", "\u2212");

function outcomeLabel(status) {
  if (status === "DONATED") return "Donated";
  if (status === "MEDICALLY_DEFERRED") return "Medically Deferred";
  if (status === "NO_SHOW") return "No-Show";
  if (status === "CANCELLED") return "Cancelled";
  return status || "Pending Verification";
}

export default function UserPortal({
  session,
  profile,
  onRefreshProfile,
  onSignOut,
}) {
  const me = session.user.id;
  const [view, setView] = useState("dashboard"); // 'dashboard' | 'create' | 'profile' | 'chats'
  const [dashTab, setDashTab] = useState("attender"); // 'attender' | 'donor'
  const [chatConvoId, setChatConvoId] = useState(null);

  const [myRequests, setMyRequests] = useState([]);
  const [openRequests, setOpenRequests] = useState([]);
  const [myResponses, setMyResponses] = useState({});
  const [myConversations, setMyConversations] = useState({});
  const [availableDonors, setAvailableDonors] = useState([]);
  const [reqVerifications, setReqVerifications] = useState({}); // reqId -> array of donor_verifications
  const [myVerifications, setMyVerifications] = useState([]); // donor's own verified history

  const [selectedReq, setSelectedReq] = useState(null);
  const [reqDonors, setReqDonors] = useState([]);
  const [rateCards, setRateCards] = useState([]);
  const [rateCardsError, setRateCardsError] = useState("");
  const [transportRequests, setTransportRequests] = useState([]);
  const [transportModalReq, setTransportModalReq] = useState(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState("");
  const [schemaNotice, setSchemaNotice] = useState("");

  // Create Request form state
  const [reqForm, setReqForm] = useState({
    patient_name: "",
    blood_group: "O+",
    units: 1,
    hospital: "",
    hospital_area: "",
    needed_by: "",
    note: "",
  });

  // External Donor form state (WhatsApp / personal contacts)
  const [extForm, setExtForm] = useState({
    external_name: "",
    external_phone: "",
    external_blood_group: "O+",
    source_note: "WhatsApp / Personal Contact",
  });

  // Donor Profile form state
  const [profForm, setProfForm] = useState({
    full_name: profile?.full_name || "",
    phone: profile?.phone || "",
    area: profile?.area || "",
    is_donor: profile?.is_donor ?? true,
    blood_group: profile?.blood_group || "O+",
    is_available: profile?.is_available ?? true,
  });

  useEffect(() => {
    if (profile) {
      setProfForm({
        full_name: profile.full_name || "",
        phone: profile.phone || "",
        area: profile.area || "",
        is_donor: profile.is_donor ?? true,
        blood_group: profile.blood_group || "O+",
        is_available: profile.is_available ?? true,
      });
    }
  }, [profile]);

  const loadAll = useCallback(async () => {
    let missingSchema = false;

    // 1. Requests I created (Patient / Attender view)
    const { data: mine } = await supabase
      .from("blood_requests")
      .select("*")
      .eq("requester_id", me)
      .order("created_at", { ascending: false });
    const myReqs = mine || [];
    setMyRequests(myReqs);

    // 2. Open requests from others (Donor view)
    const { data: others } = await supabase
      .from("blood_requests")
      .select("*, requester:profiles!requester_id(full_name, phone)")
      .eq("status", "open")
      .neq("requester_id", me)
      .order("created_at", { ascending: false });
    setOpenRequests(others || []);

    // 3. My donor responses (request_donors)
    const { data: resp, error: respErr } = await supabase
      .from("request_donors")
      .select("*")
      .eq("donor_id", me);
    if (respErr) {
      missingSchema = true;
    } else {
      const map = {};
      (resp || []).forEach((r) => {
        map[r.request_id] = r;
      });
      setMyResponses(map);
    }

    // 4. My conversations (to jump straight to chat threads)
    const { data: convs } = await supabase
      .from("conversations")
      .select("id, request_id, requester_id, donor_id")
      .or(`requester_id.eq.${me},donor_id.eq.${me}`);
    const convMap = {};
    (convs || []).forEach((c) => {
      convMap[`${c.request_id}_${c.donor_id}`] = c.id;
      if (c.donor_id === me) {
        convMap[c.request_id] = c.id;
      }
    });
    setMyConversations(convMap);

    // 5. Registered available donors on platform
    const { data: donors } = await supabase
      .from("profiles")
      .select("*")
      .neq("role", "hospital")
      .eq("is_donor", true)
      .eq("is_available", true)
      .neq("id", me);
    setAvailableDonors(donors || []);

    // 6. Hospital verification records for my requests
    const myReqIds = myReqs.map((r) => r.id);
    if (myReqIds.length > 0) {
      const { data: rVerifs, error: rvErr } = await supabase
        .from("donor_verifications")
        .select("*")
        .in("request_id", myReqIds);
      if (rvErr) {
        missingSchema = true;
      } else {
        const grouped = {};
        (rVerifs || []).forEach((v) => {
          grouped[v.request_id] = grouped[v.request_id] || [];
          grouped[v.request_id].push(v);
        });
        setReqVerifications(grouped);
      }
    } else {
      setReqVerifications({});
    }

    // 7. My own verified donation history as a donor
    const { data: ownVerifs, error: ovErr } = await supabase
      .from("donor_verifications")
      .select("*, request:blood_requests(hospital, blood_group, units, patient_name)")
      .eq("donor_id", me)
      .order("updated_at", { ascending: false });
    if (ovErr) {
      missingSchema = true;
    } else {
      setMyVerifications(ownVerifs || []);
    }

    // 8. Transport rate cards & transport coordination requests
    try {
      const cards = await fetchRateCards();
      setRateCards(cards);
      setRateCardsError("");
    } catch (rcErr) {
      setRateCardsError(rcErr.message || "Rate cards table not initialized.");
    }

    try {
      const trs = await fetchTransportRequestsForUser(me);
      setTransportRequests(trs);
    } catch {
      // transport_requests table may not exist yet if transport_schema.sql hasn't been run
    }

    setSchemaNotice(
      missingSchema
        ? "Some coordination or verification tables are not yet initialized in Supabase. Run supabase/unified_schema.sql in your SQL Editor to enable all sub-features."
        : ""
    );
  }, [me]);

  useEffect(() => {
    loadAll();
    const ch = supabase
      .channel("user-portal:" + me)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "blood_requests" },
        loadAll
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "donor_verifications" },
        loadAll
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "request_donors" },
        loadAll
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "conversations" },
        loadAll
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "transport_requests" },
        loadAll
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [me, loadAll]);

  const loadRequestDonors = async (reqObj) => {
    setSelectedReq(reqObj);
    setExtForm((p) => ({ ...p, external_blood_group: reqObj.blood_group }));
    const { data, error } = await supabase
      .from("request_donors")
      .select("*, donor:profiles!donor_id(full_name, phone, blood_group, area)")
      .eq("request_id", reqObj.id)
      .order("created_at", { ascending: false });

    if (error) {
      setBanner(
        "Could not load linked donors. Ensure supabase/unified_schema.sql has been run."
      );
      setReqDonors([]);
    } else {
      setReqDonors(data || []);
    }
  };

  // Create a new blood request
  const handleCreateRequest = async (e) => {
    e.preventDefault();
    setBusy(true);
    setBanner("");

    const payload = {
      requester_id: me,
      patient_name: reqForm.patient_name.trim(),
      blood_group: reqForm.blood_group,
      units: Number(reqForm.units),
      hospital: reqForm.hospital.trim(),
      hospital_area: reqForm.hospital_area.trim(),
      needed_by: reqForm.needed_by
        ? new Date(reqForm.needed_by).toISOString()
        : null,
      note: reqForm.note.trim(),
    };

    let { data, error } = await supabase
      .from("blood_requests")
      .insert(payload)
      .select()
      .single();

    // Backwards-compatible fallback if older schema lacks patient_name / hospital_area
    if (error && /column.*(patient_name|hospital_area)/i.test(error.message)) {
      const fallback = await supabase
        .from("blood_requests")
        .insert({
          requester_id: me,
          blood_group: payload.blood_group,
          units: payload.units,
          hospital: payload.hospital,
          needed_by: payload.needed_by,
          note: `${payload.patient_name ? `Patient: ${payload.patient_name}. ` : ""}${
            payload.hospital_area ? `Area: ${payload.hospital_area}. ` : ""
          }${payload.note}`.trim(),
        })
        .select()
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    setBusy(false);
    if (error) {
      setBanner("Could not create request: " + error.message);
      return;
    }

    setReqForm({
      patient_name: "",
      blood_group: "O+",
      units: 1,
      hospital: "",
      hospital_area: "",
      needed_by: "",
      note: "",
    });
    setBanner("Blood request published! Hospitals and matching donors can now see it.");
    await loadAll();
    setView("dashboard");
    setDashTab("attender");
    if (data) loadRequestDonors(data);
  };

  // Donor accepts or declines an open request
  const handleDonorDecision = async (requestId, decision) => {
    setBusy(true);
    setBanner("");
    const existing = myResponses[requestId];

    if (existing) {
      await supabase
        .from("request_donors")
        .update({ status: decision })
        .eq("id", existing.id);
    } else {
      const { error } = await supabase.from("request_donors").insert({
        request_id: requestId,
        donor_id: me,
        added_by: me,
        is_external: false,
        status: decision,
      });
      if (error && !/relation.*request_donors/i.test(error.message)) {
        setBanner("Error saving response: " + error.message);
        setBusy(false);
        return;
      }
    }

    if (decision === "accepted") {
      const { data: convoId, error: rpcErr } = await supabase.rpc(
        "accept_request",
        { p_request_id: requestId }
      );
      if (rpcErr) {
        setBanner("Could not open chat thread: " + rpcErr.message);
      } else {
        setChatConvoId(convoId);
        setBanner(
          "Request accepted! The hospital can now track your arrival and you can chat directly."
        );
      }
    } else {
      setBanner("Request declined.");
    }

    await loadAll();
    setBusy(false);
  };

  // Patient/Attender invites a registered platform donor
  const handleInvitePlatformDonor = async (donorId) => {
    if (!selectedReq) return;
    setBusy(true);
    const { error } = await supabase.from("request_donors").insert({
      request_id: selectedReq.id,
      donor_id: donorId,
      added_by: me,
      is_external: false,
      status: "invited",
    });
    if (error) setBanner(error.message);
    await loadRequestDonors(selectedReq);
    setBusy(false);
  };

  // Patient/Attender logs an external donor (WhatsApp / friend)
  const handleAddExternalDonor = async (e) => {
    e.preventDefault();
    if (!selectedReq) return;
    setBusy(true);
    const { error } = await supabase.from("request_donors").insert({
      request_id: selectedReq.id,
      donor_id: null,
      added_by: me,
      is_external: true,
      external_name: extForm.external_name.trim(),
      external_phone: extForm.external_phone.trim(),
      external_blood_group: extForm.external_blood_group,
      source_note: extForm.source_note.trim() || "WhatsApp / Personal Contact",
      status: "approved",
    });
    if (error) {
      setBanner(error.message);
    } else {
      setExtForm({
        external_name: "",
        external_phone: "",
        external_blood_group: selectedReq.blood_group,
        source_note: "WhatsApp / Personal Contact",
      });
      setBanner("External donor added and visible to hospital coordination.");
    }
    await loadRequestDonors(selectedReq);
    setBusy(false);
  };

  const handleUpdateDonorStatus = async (rowId, newStatus) => {
    setBusy(true);
    await supabase
      .from("request_donors")
      .update({ status: newStatus })
      .eq("id", rowId);
    if (selectedReq) await loadRequestDonors(selectedReq);
    setBusy(false);
  };

  const handleMarkFulfilled = async (reqId) => {
    const { error } = await supabase
      .from("blood_requests")
      .update({ status: "fulfilled" })
      .eq("id", reqId);
    if (error) setBanner(error.message);
    setSelectedReq(null);
    await loadAll();
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setBusy(true);
    setBanner("");
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: profForm.full_name.trim(),
        phone: profForm.phone.trim(),
        area: profForm.area.trim(),
        is_donor: profForm.is_donor,
        blood_group: profForm.is_donor ? profForm.blood_group : null,
        is_available: profForm.is_available,
      })
      .eq("id", me);

    setBusy(false);
    if (error) {
      setBanner("Could not save profile: " + error.message);
    } else {
      setBanner("Donor profile saved!");
      if (onRefreshProfile) onRefreshProfile();
      loadAll();
    }
  };

  const openChatThread = (convoId = null) => {
    setChatConvoId(convoId);
    setView("chats");
    setBanner("");
  };

  const getVerifiedCount = (reqId) =>
    (reqVerifications[reqId] || []).filter((v) => v.outcome_status === "DONATED")
      .length;

  const linkedDonorIds = new Set(
    reqDonors.map((d) => d.donor_id).filter(Boolean)
  );
  const unlinkedDonors = availableDonors.filter(
    (d) => !linkedDonorIds.has(d.id)
  );

  const myVerifByReq = new Map(myVerifications.map((v) => [v.request_id, v]));
  const totalDonationsVerified = myVerifications.filter(
    (v) => v.outcome_status === "DONATED"
  ).length;

  const myDonorTransportByReq = new Map(
    transportRequests
      .filter((t) => t.donor_id === me)
      .map((t) => [t.blood_request_id, t])
  );

  const pendingRecipientFares = transportRequests.filter(
    (t) =>
      t.recipient_id === me &&
      t.transport_option === "cab" &&
      (t.approval_status === APPROVAL_STATUSES.PENDING ||
        t.approval_status === APPROVAL_STATUSES.CLARIFICATION_REQUESTED)
  );

  return (
    <div className="bb-shell">
      {/* Desktop Sidebar */}
      <aside className="bb-side">
        <div className="brand">
          <span className="rd-drop sm" />
          BloodBridge
        </div>
        <button
          className={`bb-nv ${view === "dashboard" ? "on" : ""}`}
          onClick={() => {
            setView("dashboard");
            setSelectedReq(null);
            setBanner("");
          }}
        >
          Patient &amp; Donor
        </button>
        <button
          className={`bb-nv ${view === "create" ? "on" : ""}`}
          onClick={() => {
            setView("create");
            setBanner("");
          }}
        >
          + Create Request
        </button>
        <button
          className={`bb-nv ${view === "profile" ? "on" : ""}`}
          onClick={() => {
            setView("profile");
            setBanner("");
          }}
        >
          Donor Profile
        </button>
        <button
          className={`bb-nv ${view === "chats" ? "on" : ""}`}
          onClick={() => openChatThread(null)}
        >
          Live Chats
        </button>
        <button className="bb-nv out" onClick={onSignOut}>
          Sign Out
        </button>
      </aside>

      {/* Main Content Area */}
      <main className={`bb-main ${view === "chats" ? "no-pad" : ""}`}>
        {view === "chats" ? (
          <ChatApp
            session={session}
            onSignOut={onSignOut}
            initialConversationId={chatConvoId}
            embedded
          />
        ) : (
          <>
            <div className="bb-top">
              <div className="bb-top-in">
                <div>
                  <h1>Hi, {profile?.full_name || session.user.email}</h1>
                  <p>
                    {profile?.is_donor
                      ? `Registered Donor (${bgLabel(profile.blood_group)}) • ${
                          profile.is_available ? "Available" : "Unavailable"
                        }${
                          totalDonationsVerified > 0
                            ? ` • ${totalDonationsVerified} Verified Donation${
                                totalDonationsVerified > 1 ? "s" : ""
                              }`
                            : ""
                        }`
                      : "Patient & Attender Coordination Dashboard"}
                  </p>
                </div>
                <div className="bb-actions">
                  <button
                    className="bb-btn-top-ghost"
                    onClick={() => openChatThread(null)}
                  >
                    Open Chats
                  </button>
                  <button
                    className="rd-btn sm"
                    onClick={() => {
                      setView("create");
                      setBanner("");
                    }}
                  >
                    + Request Blood
                  </button>
                </div>
              </div>
            </div>

            <div className="bb-wrap">
              {schemaNotice && <div className="bb-msg-warn">{schemaNotice}</div>}
              {banner && <div className="bb-msg-ok">{banner}</div>}
              {pendingRecipientFares.length > 0 && (
                <div className="bb-tr-notif-banner">
                  <div>
                    <strong>
                      {pendingRecipientFares.length} Cab Fare Quote
                      {pendingRecipientFares.length > 1 ? "s" : ""} Awaiting
                      Your Approval
                    </strong>
                    <div className="bb-mu">
                      {pendingRecipientFares[0].donor?.full_name || "A donor"}{" "}
                      submitted{" "}
                      <b>
                        {formatCurrency(pendingRecipientFares[0].submitted_fare)}
                      </b>{" "}
                      ({pendingRecipientFares[0].provider?.toUpperCase()}) for{" "}
                      {pendingRecipientFares[0].destination}.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="rd-btn sm"
                    onClick={() => {
                      const reqObj = myRequests.find(
                        (r) => r.id === pendingRecipientFares[0].blood_request_id
                      );
                      if (reqObj) {
                        setView("dashboard");
                        loadRequestDonors(reqObj);
                      }
                    }}
                  >
                    Review Fare
                  </button>
                </div>
              )}

              {/* VIEW 1: DASHBOARDS */}
              {view === "dashboard" && !selectedReq && (
                <>
                  <div className="bb-grid3">
                    <div className="bb-card">
                      <div className="bb-mu">My Blood Requests</div>
                      <div className="bb-big">{myRequests.length}</div>
                    </div>
                    <div className="bb-card">
                      <div className="bb-mu">Open Requests Nearby</div>
                      <div className="bb-big">{openRequests.length}</div>
                    </div>
                    <div className="bb-card">
                      <div className="bb-mu">Verified Donations</div>
                      <div className="bb-big" style={{ color: "var(--ok)" }}>
                        {totalDonationsVerified}
                      </div>
                    </div>
                    <div className="bb-card">
                      <div className="bb-mu">My Blood Group</div>
                      <div className="bb-big" style={{ color: "var(--red)" }}>
                        {profile?.is_donor ? bgLabel(profile.blood_group) : "Not Set"}
                      </div>
                    </div>
                  </div>

                  <div className="bb-tabs">
                    <button
                      className={dashTab === "attender" ? "on" : ""}
                      onClick={() => setDashTab("attender")}
                    >
                      Patient / Attender Dashboard ({myRequests.length})
                    </button>
                    <button
                      className={dashTab === "donor" ? "on" : ""}
                      onClick={() => setDashTab("donor")}
                    >
                      Donor Dashboard ({openRequests.length})
                    </button>
                  </div>

                  {/* PATIENT / ATTENDER DASHBOARD */}
                  {dashTab === "attender" && (
                    <div className="bb-grid2">
                      {myRequests.length === 0 ? (
                        <div className="bb-card">
                          <p className="bb-mu">
                            You haven&apos;t created any blood requests yet.
                          </p>
                          <br />
                          <button
                            className="rd-btn sm"
                            onClick={() => setView("create")}
                          >
                            + Create Blood Request
                          </button>
                        </div>
                      ) : (
                        myRequests.map((r) => {
                          const verified = getVerifiedCount(r.id);
                          const remaining = calculateRemainingRequirement(
                            r.units,
                            verified
                          );
                          const pct = Math.min(
                            100,
                            Math.round((verified / Math.max(1, r.units)) * 100)
                          );
                          return (
                            <div className="bb-card" key={r.id}>
                              <div className="bb-item">
                                <span className="rd-drop">
                                  {bgLabel(r.blood_group)}
                                </span>
                                <div className="m">
                                  <b>{r.patient_name || "Emergency Request"}</b>
                                  <div className="bb-mu">
                                    {r.units} unit{r.units > 1 ? "s" : ""} •{" "}
                                    {r.hospital}
                                  </div>
                                  {r.hospital_area && (
                                    <div className="bb-mu">
                                      Area: {r.hospital_area}
                                    </div>
                                  )}
                                </div>
                                <span
                                  className={`rd-pill ${
                                    r.status === "open" ? "" : "x"
                                  }`}
                                >
                                  {r.status}
                                </span>
                              </div>

                              {/* Live Hospital Verification Progress Bar */}
                              <div className="bb-prog-wrap">
                                <div className="bb-prog-meta">
                                  <span>
                                    Hospital verified: <b>{verified}</b> /{" "}
                                    {r.units} units
                                  </span>
                                  <span
                                    style={{
                                      color:
                                        remaining > 0
                                          ? "var(--red)"
                                          : "var(--ok)",
                                      fontWeight: 700,
                                    }}
                                  >
                                    {remaining > 0
                                      ? `${remaining} remaining`
                                      : "Fulfilled"}
                                  </span>
                                </div>
                                <div className="bb-prog-bar">
                                  <div
                                    className="bb-prog-fill"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>

                              {r.note && (
                                <div className="bb-note">Note: {r.note}</div>
                              )}
                              {r.closure_reason && r.status !== "open" && (
                                <div className="bb-note">
                                  Hospital closure note: {r.closure_reason}
                                </div>
                              )}

                              <div
                                className="bb-actions"
                                style={{ marginTop: "14px" }}
                              >
                                <button
                                  className="rd-btn sm"
                                  onClick={() => loadRequestDonors(r)}
                                >
                                  Manage Donors &amp; Transport
                                  {transportRequests.some(
                                    (t) =>
                                      t.blood_request_id === r.id &&
                                      t.recipient_id === me &&
                                      t.approval_status ===
                                        APPROVAL_STATUSES.PENDING
                                  )
                                    ? " • Fare Pending"
                                    : ""}
                                </button>
                                <button
                                  className="bb-btn-ghost"
                                  onClick={() => openChatThread(null)}
                                >
                                  Chats
                                </button>
                                {r.status === "open" && (
                                  <button
                                    className="bb-btn-ok"
                                    onClick={() => handleMarkFulfilled(r.id)}
                                  >
                                    Mark Fulfilled
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* DONOR DASHBOARD */}
                  {dashTab === "donor" && (
                    <div className="bb-grid2">
                      {openRequests.length === 0 ? (
                        <div className="bb-card">
                          <p className="bb-mu">
                            No open blood requests from other users right now.
                          </p>
                        </div>
                      ) : (
                        openRequests.map((r) => {
                          const resp = myResponses[r.id];
                          const verif = myVerifByReq.get(r.id);
                          const convoId = myConversations[r.id];
                          const status =
                            resp?.status || (convoId ? "accepted" : null);
                          return (
                            <div className="bb-card" key={r.id}>
                              <div className="bb-item">
                                <span className="rd-drop">
                                  {bgLabel(r.blood_group)}
                                </span>
                                <div className="m">
                                  <b>{r.hospital}</b>
                                  <div className="bb-mu">
                                    Patient:{" "}
                                    {r.patient_name ||
                                      r.requester?.full_name ||
                                      "Patient"}{" "}
                                    • {r.units} unit{r.units > 1 ? "s" : ""}
                                  </div>
                                  {r.hospital_area && (
                                    <div className="bb-mu">
                                      Area: {r.hospital_area}
                                    </div>
                                  )}
                                </div>
                                {profile?.blood_group === r.blood_group && (
                                  <span className="rd-pill">Match</span>
                                )}
                              </div>

                              {r.note && (
                                <div className="bb-note">{r.note}</div>
                              )}

                              {verif && (
                                <div className="bb-note">
                                  Hospital status:{" "}
                                  <b>
                                    {verif.outcome_status
                                      ? outcomeLabel(verif.outcome_status)
                                      : verif.arrival_status === "arrived"
                                      ? "Arrival Confirmed"
                                      : "Awaiting Arrival"}
                                  </b>
                                </div>
                              )}

                              {myDonorTransportByReq.get(r.id) && (
                                <div className="bb-note">
                                  Transport:{" "}
                                  <b>
                                    {
                                      myDonorTransportByReq.get(r.id)
                                        .transport_status
                                    }
                                  </b>
                                  {myDonorTransportByReq.get(r.id)
                                    .submitted_fare
                                    ? ` • Fare: ${formatCurrency(
                                        myDonorTransportByReq.get(r.id)
                                          .submitted_fare
                                      )}`
                                    : ""}
                                </div>
                              )}

                              <div
                                className="bb-actions"
                                style={{ marginTop: "14px" }}
                              >
                                <button
                                  className="bb-btn-ok"
                                  disabled={
                                    busy ||
                                    status === "accepted" ||
                                    status === "approved"
                                  }
                                  onClick={() =>
                                    handleDonorDecision(r.id, "accepted")
                                  }
                                >
                                  {status === "accepted" ||
                                  status === "approved"
                                    ? "Accepted ✓"
                                    : "Accept"}
                                </button>
                                <button
                                  className="bb-btn-no"
                                  disabled={busy || status === "declined"}
                                  onClick={() =>
                                    handleDonorDecision(r.id, "declined")
                                  }
                                >
                                  {status === "declined"
                                    ? "Declined"
                                    : "Decline"}
                                </button>
                                {(status === "accepted" ||
                                  status === "approved" ||
                                  convoId) && (
                                  <>
                                    <button
                                      className="rd-btn sm"
                                      onClick={() => setTransportModalReq(r)}
                                    >
                                      {myDonorTransportByReq.get(r.id)
                                        ? "Manage Transport"
                                        : "Arrange Transport"}
                                    </button>
                                    <button
                                      className="bb-btn-ghost"
                                      onClick={() => openChatThread(convoId)}
                                    >
                                      Open Chat
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </>
              )}

              {/* MANAGE DONORS ON A SPECIFIC REQUEST */}
              {view === "dashboard" && selectedReq && (
                <>
                  <div>
                    <button
                      className="bb-btn-ghost"
                      onClick={() => {
                        setSelectedReq(null);
                        setBanner("");
                      }}
                    >
                      ← Back to Dashboards
                    </button>
                  </div>

                  <div className="bb-card">
                    <div className="bb-item">
                      <span className="rd-drop">
                        {bgLabel(selectedReq.blood_group)}
                      </span>
                      <div className="m">
                        <b>{selectedReq.patient_name || "Emergency Request"}</b>
                        <div className="bb-mu">
                          {selectedReq.units} units needed at{" "}
                          {selectedReq.hospital}
                          {selectedReq.hospital_area
                            ? ` (${selectedReq.hospital_area})`
                            : ""}
                        </div>
                      </div>
                      <span
                        className={`rd-pill ${
                          selectedReq.status === "open" ? "" : "x"
                        }`}
                      >
                        {selectedReq.status}
                      </span>
                    </div>
                  </div>

                  <RecipientTransportPanel
                    transportItems={transportRequests.filter(
                      (t) =>
                        t.blood_request_id === selectedReq.id &&
                        t.recipient_id === me
                    )}
                    onUpdated={loadAll}
                    onOpenChat={(item) => {
                      const cId =
                        myConversations[`${selectedReq.id}_${item.donor_id}`];
                      openChatThread(cId || null);
                    }}
                  />

                  <div className="bb-card">
                    <h3>Coordinated Donors ({reqDonors.length})</h3>
                    {reqDonors.length === 0 ? (
                      <p className="bb-mu">
                        No donors linked yet. Invite a platform donor or add an
                        external WhatsApp donor below.
                      </p>
                    ) : (
                      reqDonors.map((d) => {
                        const name = d.is_external
                          ? d.external_name
                          : d.donor?.full_name;
                        const phone = d.is_external
                          ? d.external_phone
                          : d.donor?.phone;
                        const grp = d.is_external
                          ? d.external_blood_group
                          : d.donor?.blood_group;
                        const convoId =
                          !d.is_external && d.donor_id
                            ? myConversations[`${selectedReq.id}_${d.donor_id}`]
                            : null;
                        const hospVerif = (
                          reqVerifications[selectedReq.id] || []
                        ).find((v) => v.donor_id === d.donor_id);

                        return (
                          <div className="bb-donor-row" key={d.id}>
                            <div>
                              <b>{name || "Donor"}</b> ({bgLabel(grp)})
                              {phone ? ` • ${phone}` : ""}
                              <div className="bb-mu">
                                Source:{" "}
                                {d.is_external
                                  ? d.source_note
                                  : "BloodBridge App"}{" "}
                                • Status: <b>{d.status.toUpperCase()}</b>
                                {hospVerif && (
                                  <>
                                    {" "}
                                    • Hospital:{" "}
                                    <b style={{ color: "var(--ok)" }}>
                                      {hospVerif.outcome_status
                                        ? outcomeLabel(hospVerif.outcome_status)
                                        : hospVerif.arrival_status === "arrived"
                                        ? "Arrived"
                                        : "Pending"}
                                    </b>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="bb-actions">
                              {convoId && (
                                <button
                                  className="bb-btn-ghost"
                                  onClick={() => openChatThread(convoId)}
                                >
                                  Chat
                                </button>
                              )}
                              <button
                                className="bb-btn-ok"
                                disabled={busy || d.status === "approved"}
                                onClick={() =>
                                  handleUpdateDonorStatus(d.id, "approved")
                                }
                              >
                                Approve
                              </button>
                              <button
                                className="bb-btn-no"
                                disabled={busy || d.status === "rejected"}
                                onClick={() =>
                                  handleUpdateDonorStatus(d.id, "rejected")
                                }
                              >
                                Decline
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="bb-grid2">
                    <div className="bb-card">
                      <h3>Invite Platform Donors</h3>
                      <p className="bb-mu">
                        Invite available donors registered on BloodBridge.
                      </p>
                      {unlinkedDonors.length === 0 ? (
                        <p className="bb-mu" style={{ marginTop: "10px" }}>
                          No other available donors right now.
                        </p>
                      ) : (
                        unlinkedDonors.map((d) => (
                          <div className="bb-donor-row" key={d.id}>
                            <div>
                              <b>{d.full_name}</b> ({bgLabel(d.blood_group)})
                              <div className="bb-mu">{d.area || "Nearby"}</div>
                            </div>
                            <button
                              className="rd-btn sm"
                              disabled={busy}
                              onClick={() => handleInvitePlatformDonor(d.id)}
                            >
                              + Invite
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="bb-card">
                      <h3>Add External Donor</h3>
                      <p className="bb-mu">
                        Found a donor on WhatsApp or via friends? Log them here
                        so hospitals and attenders can track commitments.
                      </p>
                      <form
                        className="bb-form"
                        style={{ marginTop: "10px" }}
                        onSubmit={handleAddExternalDonor}
                      >
                        <input
                          className="bb-in"
                          required
                          placeholder="Donor Full Name"
                          value={extForm.external_name}
                          onChange={(e) =>
                            setExtForm({
                              ...extForm,
                              external_name: e.target.value,
                            })
                          }
                        />
                        <input
                          className="bb-in"
                          required
                          placeholder="Donor Phone Number"
                          value={extForm.external_phone}
                          onChange={(e) =>
                            setExtForm({
                              ...extForm,
                              external_phone: e.target.value,
                            })
                          }
                        />
                        <select
                          className="bb-in"
                          value={extForm.external_blood_group}
                          onChange={(e) =>
                            setExtForm({
                              ...extForm,
                              external_blood_group: e.target.value,
                            })
                          }
                        >
                          {BLOOD_GROUPS.map((g) => (
                            <option key={g} value={g}>
                              Blood Group: {g}
                            </option>
                          ))}
                        </select>
                        <input
                          className="bb-in"
                          placeholder="Source (e.g. WhatsApp Group, Friend)"
                          value={extForm.source_note}
                          onChange={(e) =>
                            setExtForm({
                              ...extForm,
                              source_note: e.target.value,
                            })
                          }
                        />
                        <button
                          type="submit"
                          className="rd-btn sm"
                          disabled={busy}
                        >
                          + Add External Donor
                        </button>
                      </form>
                    </div>
                  </div>
                </>
              )}

              {/* VIEW 2: CREATE BLOOD REQUEST */}
              {view === "create" && (
                <div className="bb-card" style={{ maxWidth: "620px" }}>
                  <h2>Create Emergency Blood Request</h2>
                  <p className="bb-mu">
                    Share verified hospital details so donors and hospital staff
                    can coordinate immediately.
                  </p>
                  <form
                    className="bb-form"
                    style={{ marginTop: "14px" }}
                    onSubmit={handleCreateRequest}
                  >
                    <label className="bb-lbl">
                      Patient Name
                      <input
                        className="bb-in"
                        required
                        placeholder="e.g. Aarav Sharma"
                        value={reqForm.patient_name}
                        onChange={(e) =>
                          setReqForm({
                            ...reqForm,
                            patient_name: e.target.value,
                          })
                        }
                      />
                    </label>

                    <div className="bb-row2">
                      <label className="bb-lbl">
                        Blood Group Needed
                        <select
                          className="bb-in"
                          value={reqForm.blood_group}
                          onChange={(e) =>
                            setReqForm({
                              ...reqForm,
                              blood_group: e.target.value,
                            })
                          }
                        >
                          {BLOOD_GROUPS.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="bb-lbl">
                        Units Required
                        <input
                          className="bb-in"
                          type="number"
                          min="1"
                          max="10"
                          required
                          value={reqForm.units}
                          onChange={(e) =>
                            setReqForm({ ...reqForm, units: e.target.value })
                          }
                        />
                      </label>
                    </div>

                    <div className="bb-row2">
                      <label className="bb-lbl">
                        Hospital Name
                        <input
                          className="bb-in"
                          required
                          placeholder="e.g. Manipal Hospital, Old Airport Rd"
                          value={reqForm.hospital}
                          onChange={(e) =>
                            setReqForm({ ...reqForm, hospital: e.target.value })
                          }
                        />
                      </label>

                      <label className="bb-lbl">
                        Hospital Area
                        <input
                          className="bb-in"
                          required
                          placeholder="e.g. Old Airport Rd"
                          value={reqForm.hospital_area}
                          onChange={(e) =>
                            setReqForm({
                              ...reqForm,
                              hospital_area: e.target.value,
                            })
                          }
                        />
                      </label>
                    </div>

                    <label className="bb-lbl">
                      Needed By (Optional)
                      <input
                        className="bb-in"
                        type="datetime-local"
                        value={reqForm.needed_by}
                        onChange={(e) =>
                          setReqForm({ ...reqForm, needed_by: e.target.value })
                        }
                      />
                    </label>

                    <label className="bb-lbl">
                      Hospital Criteria / Notes
                      <textarea
                        className="bb-in"
                        rows="3"
                        placeholder="e.g. Blood bank open 9 AM - 5 PM, bring Govt ID, Gate 2"
                        value={reqForm.note}
                        onChange={(e) =>
                          setReqForm({ ...reqForm, note: e.target.value })
                        }
                      />
                    </label>

                    <button type="submit" className="rd-btn w" disabled={busy}>
                      {busy ? "Publishing..." : "Publish Blood Request"}
                    </button>
                  </form>
                </div>
              )}

              {/* VIEW 3: DONOR PROFILE & VERIFIED HISTORY */}
              {view === "profile" && (
                <div className="bb-grid2">
                  <div className="bb-card">
                    <h2>Donor Registration &amp; Profile</h2>
                    <p className="bb-mu">
                      Update your blood group, location, and availability.
                    </p>
                    <form
                      className="bb-form"
                      style={{ marginTop: "14px" }}
                      onSubmit={handleSaveProfile}
                    >
                      <label className="bb-lbl">
                        Full Name
                        <input
                          className="bb-in"
                          required
                          value={profForm.full_name}
                          onChange={(e) =>
                            setProfForm({
                              ...profForm,
                              full_name: e.target.value,
                            })
                          }
                        />
                      </label>

                      <div className="bb-row2">
                        <label className="bb-lbl">
                          Phone Number
                          <input
                            className="bb-in"
                            required
                            placeholder="Mobile number"
                            value={profForm.phone}
                            onChange={(e) =>
                              setProfForm({
                                ...profForm,
                                phone: e.target.value,
                              })
                            }
                          />
                        </label>

                        <label className="bb-lbl">
                          Area / Locality
                          <input
                            className="bb-in"
                            required
                            placeholder="e.g. Indiranagar"
                            value={profForm.area}
                            onChange={(e) =>
                              setProfForm({ ...profForm, area: e.target.value })
                            }
                          />
                        </label>
                      </div>

                      <label className="bb-check">
                        <input
                          type="checkbox"
                          checked={profForm.is_donor}
                          onChange={(e) =>
                            setProfForm({
                              ...profForm,
                              is_donor: e.target.checked,
                            })
                          }
                        />
                        Register me as a Blood Donor
                      </label>

                      {profForm.is_donor && (
                        <>
                          <label className="bb-lbl">
                            Blood Group
                            <select
                              className="bb-in"
                              value={profForm.blood_group}
                              onChange={(e) =>
                                setProfForm({
                                  ...profForm,
                                  blood_group: e.target.value,
                                })
                              }
                            >
                              {BLOOD_GROUPS.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="bb-check">
                            <input
                              type="checkbox"
                              checked={profForm.is_available}
                              onChange={(e) =>
                                setProfForm({
                                  ...profForm,
                                  is_available: e.target.checked,
                                })
                              }
                            />
                            Currently available to donate blood
                          </label>
                        </>
                      )}

                      <button type="submit" className="rd-btn w" disabled={busy}>
                        {busy ? "Saving..." : "Save Donor Profile"}
                      </button>
                    </form>
                  </div>

                  <div className="bb-card">
                    <h2>Verified Donation History</h2>
                    <p className="bb-mu">
                      Official outcomes confirmed by hospital staff. Medically
                      deferred visits are never penalized.
                    </p>
                    <div style={{ marginTop: "12px" }}>
                      {myVerifications.length === 0 ? (
                        <p className="bb-mu">
                          No hospital-verified visits yet. Once you donate, your
                          verified history appears here.
                        </p>
                      ) : (
                        myVerifications.map((v) => (
                          <div className="bb-donor-row" key={v.id}>
                            <div>
                              <b>{v.request?.hospital || "Hospital"}</b> (
                              {bgLabel(v.request?.blood_group)})
                              <div className="bb-mu">
                                {v.verified_at
                                  ? new Date(v.verified_at).toLocaleDateString()
                                  : new Date(v.updated_at).toLocaleDateString()}
                                {v.arrival_status === "arrived"
                                  ? " • Arrival Confirmed"
                                  : ""}
                              </div>
                            </div>
                            <span
                              className={`rd-pill ${
                                v.outcome_status === "DONATED"
                                  ? ""
                                  : v.outcome_status === "MEDICALLY_DEFERRED"
                                  ? "warn"
                                  : "x"
                              }`}
                            >
                              {outcomeLabel(v.outcome_status)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="bb-bot">
        <button
          className={view === "dashboard" ? "on" : ""}
          onClick={() => {
            setView("dashboard");
            setSelectedReq(null);
          }}
        >
          Dashboard
        </button>
        <button
          className={view === "create" ? "on" : ""}
          onClick={() => setView("create")}
        >
          + Request
        </button>
        <button
          className={view === "profile" ? "on" : ""}
          onClick={() => setView("profile")}
        >
          Profile
        </button>
        <button
          className={view === "chats" ? "on" : ""}
          onClick={() => openChatThread(null)}
        >
          Chats
        </button>
        <button onClick={onSignOut}>Exit</button>
      </nav>

      {/* Donor Transport Coordination Modal */}
      {transportModalReq && (
        <div
          className="bb-tr-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="bb-tr-modal-dialog">
            <DonorTransportPanel
              bloodRequest={transportModalReq}
              profile={profile}
              transportRecord={
                myDonorTransportByReq.get(transportModalReq.id) || null
              }
              rateCards={rateCards}
              rateCardsError={rateCardsError}
              onUpdated={loadAll}
              onOpenChat={() => {
                const cId = myConversations[transportModalReq.id];
                setTransportModalReq(null);
                openChatThread(cId || null);
              }}
              onClose={() => setTransportModalReq(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
