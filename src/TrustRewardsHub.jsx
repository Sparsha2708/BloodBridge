import React, { useState, useEffect } from "react";

const STORAGE_KEY = "bloodbridge_trust_rewards_v1";

const INITIAL_STATE = {
  donorName: "Verified Donor",
  hospitalVerified: false,
  stats: { completed: 2, deferred: 1, noShow: 0, activeRequests: 3 },
  history: [
    { id: "DON-104", hospital: "St. John's Medical Centre", date: "2026-11-12", status: "Completed", verifiedBy: "Dr. Menon (Blood Bank)" },
    { id: "DON-109", hospital: "Aster CMI Hospital", date: "2026-11-28", status: "Medically Deferred", verifiedBy: "Staff Nurse Kavya" },
    { id: "DON-115", hospital: "Manipal Hospital", date: "2026-12-10", status: "Completed", verifiedBy: "Dr. Rao (Blood Bank)" },
  ],
  trees: [
    { id: "TREE-BB-2041", species: "Neem (Azadirachta indica)", location: "Yelahanka Lake Drive, Bengaluru", date: "2026-12-12" },
  ],
  vouchers: [
    { id: "EYE-2026-881", title: "Free Comprehensive Eye Checkup", partner: "Partner Hospital Ophthalmology Desk", expiry: "2027-06-10", redeemed: false },
  ],
  notifications: [
    { id: 1, text: "Hospital confirmed donation DON-115. Tree pledge TREE-BB-2041 issued!", read: false, time: "2h ago" },
    { id: 2, text: "Note: Medical deferral DON-109 did NOT reduce your trust score.", read: false, time: "1d ago" },
  ],
};

function calcTrustScore({ completed, noShow }) {
  const base = 70 + completed * 12 - noShow * 20;
  return Math.max(0, Math.min(100, base));
}

export default function TrustRewardsHub() {
  const [data, setData] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : INITIAL_STATE;
    } catch {
      return INITIAL_STATE;
    }
  });
  const [activeTab, setActiveTab] = useState("trust");
  const [hospitalCode, setHospitalCode] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }, [data]);

  const trustScore = calcTrustScore(data.stats);
  const unreadCount = data.notifications.filter((n) => !n.read).length;

  const handleConfirmDonation = () => {
    // Anti-spoofing demo: block self-reporting without hospital staff code
    if (hospitalCode.trim().toUpperCase() !== "HOSP-2026") {
      setMsg("Blocked: Unverified self-claim. Enter hospital confirmation code (Demo: HOSP-2026).");
      return;
    }
    const newId = `DON-${Math.floor(120 + Math.random() * 800)}`;
    const newTreeId = `TREE-BB-${Math.floor(3000 + Math.random() * 900)}`;
    const newVoucherId = `EYE-2026-${Math.floor(100 + Math.random() * 899)}`;
    const today = new Date().toISOString().slice(0, 10);

    setData((prev) => ({
      ...prev,
      hospitalVerified: true,
      stats: { ...prev.stats, completed: prev.stats.completed + 1 },
      history: [
        { id: newId, hospital: "BMS Partner Blood Bank", date: today, status: "Completed", verifiedBy: "Hospital Staff (Verified)" },
        ...prev.history,
      ],
      trees: [
        { id: newTreeId, species: "Honge (Pongamia pinnata)", location: "Bengaluru Urban Green Belt", date: today },
        ...prev.trees,
      ],
      vouchers: [
        { id: newVoucherId, title: "Free Comprehensive Eye Checkup", partner: "Partner Hospital Ophthalmology Desk", expiry: "2027-12-20", redeemed: false },
        ...prev.vouchers,
      ],
      notifications: [
        { id: Date.now(), text: `Verified! ${newId} logged. Tree ${newTreeId} planted in your name + Eye Checkup voucher unlocked.`, read: false, time: "Just now" },
        ...prev.notifications,
      ],
    }));
    setHospitalCode("");
    setMsg(`Success! Donation ${newId} verified. Tree & hospital voucher issued.`);
  };

  const markAllRead = () => {
    setData((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  };

  const redeemVoucher = (id) => {
    setData((prev) => ({
      ...prev,
      vouchers: prev.vouchers.map((v) => (v.id === id ? { ...v, redeemed: true } : v)),
    }));
  };

  return (
    <div style={styles.container}>
      {/* Top Analytics Strip */}
      <div style={styles.kpiGrid}>
        <div style={styles.kpiCard}><strong>{trustScore}/100</strong><span>Trust Score</span></div>
        <div style={styles.kpiCard}><strong>{data.stats.completed}</strong><span>Verified Donations</span></div>
        <div style={styles.kpiCard}><strong>{data.stats.deferred}</strong><span>Deferred (Neutral)</span></div>
        <div style={styles.kpiCard}><strong>{data.trees.length}</strong><span>Trees Planted</span></div>
      </div>

      {/* Tabs */}
      <div style={styles.tabs}>
        <button style={activeTab === "trust" ? styles.tabActive : styles.tab} onClick={() => setActiveTab("trust")}>
          Trust & Verification
        </button>
        <button style={activeTab === "rewards" ? styles.tabActive : styles.tab} onClick={() => setActiveTab("rewards")}>
          Rewards (Trees & Checkups)
        </button>
        <button style={activeTab === "alerts" ? styles.tabActive : styles.tab} onClick={() => setActiveTab("alerts")}>
          Notifications {unreadCount > 0 && <span style={styles.badge}>{unreadCount}</span>}
        </button>
      </div>

      {/* TAB 1: Trust & Verification */}
      {activeTab === "trust" && (
        <div style={styles.card}>
          <h3>Hospital-Verified Confirmation (Anti-Spoofing)</h3>
          <p style={{ fontSize: 13, color: "#555" }}>
            Donors cannot self-report completed donations. Only a hospital-issued code unlocks trust score updates and rewards.
            (Demo code: <code>HOSP-2026</code>)
          </p>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              style={styles.input}
              placeholder="Enter hospital staff code..."
              value={hospitalCode}
              onChange={(e) => setHospitalCode(e.target.value)}
            />
            <button style={styles.primaryBtn} onClick={handleConfirmDonation}>
              Verify Donation
            </button>
          </div>
          {msg && <p style={{ fontSize: 13, fontWeight: 600, color: msg.startsWith("Blocked") ? "#b91c1c" : "#15803d" }}>{msg}</p>}

          <h4 style={{ marginTop: 18 }}>Interaction History</h4>
          {data.history.map((h) => (
            <div key={h.id} style={styles.listRow}>
              <div>
                <strong>{h.id}</strong> — {h.hospital}
                <div style={{ fontSize: 12, color: "#666" }}>{h.date} · {h.verifiedBy}</div>
              </div>
              <span style={{
                ...styles.pill,
                background: h.status === "Completed" ? "#dcfce7" : "#fef9c3",
                color: h.status === "Completed" ? "#166534" : "#854d0e",
              }}>
                {h.status}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* TAB 2: Rewards */}
      {activeTab === "rewards" && (
        <div style={styles.card}>
          <h3>Named Tree Plantations</h3>
          {data.trees.map((t) => (
            <div key={t.id} style={styles.rewardBox}>
              <strong>{t.id} — Planted in {data.donorName}&apos;s Name</strong>
              <div style={{ fontSize: 13, color: "#444" }}>Species: {t.species}</div>
              <div style={{ fontSize: 12, color: "#666" }}>{t.location} · {t.date}</div>
            </div>
          ))}

          <h3 style={{ marginTop: 20 }}>Hospital Appreciation Vouchers</h3>
          {data.vouchers.map((v) => (
            <div key={v.id} style={styles.listRow}>
              <div>
                <strong>{v.title}</strong> ({v.id})
                <div style={{ fontSize: 12, color: "#666" }}>{v.partner} · Valid until {v.expiry}</div>
              </div>
              {v.redeemed ? (
                <span style={{ ...styles.pill, background: "#e5e7eb", color: "#374151" }}>Redeemed</span>
              ) : (
                <button style={styles.primaryBtn} onClick={() => redeemVoucher(v.id)}>Redeem</button>
              )}
            </div>
          ))}
          <p style={{ fontSize: 11, color: "#777", marginTop: 12 }}>
            *Appreciation rewards are sponsor/hospital-funded for verified voluntary participation, not payment for blood.
          </p>
        </div>
      )}

      {/* TAB 3: Notifications */}
      {activeTab === "alerts" && (
        <div style={styles.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3>Live Notifications</h3>
            <button style={styles.tab} onClick={markAllRead}>Mark all read</button>
          </div>
          {data.notifications.map((n) => (
            <div key={n.id} style={{ ...styles.listRow, background: n.read ? "#fff" : "#fef2f2" }}>
              <span style={{ fontSize: 13 }}>{n.text}</span>
              <span style={{ fontSize: 11, color: "#888" }}>{n.time}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const styles = {
  container: { maxWidth: 820, margin: "16px auto", padding: 16, fontFamily: "system-ui, sans-serif" },
  kpiGrid: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginBottom: 16 },
  kpiCard: { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", alignItems: "center", fontSize: 13 },
  tabs: { display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" },
  tab: { padding: "8px 14px", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", cursor: "pointer", fontWeight: 500 },
  tabActive: { padding: "8px 14px", borderRadius: 8, border: "1px solid #b91c1c", background: "#b91c1c", color: "#fff", cursor: "pointer", fontWeight: 600 },
  badge: { marginLeft: 6, background: "#fef08a", color: "#854d0e", borderRadius: 999, padding: "1px 7px", fontSize: 11 },
  card: { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 16 },
  input: { flex: 1, padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db" },
  primaryBtn: { padding: "8px 14px", borderRadius: 8, border: "none", background: "#b91c1c", color: "#fff", cursor: "pointer", fontWeight: 600 },
  listRow: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 8px", borderBottom: "1px solid #f3f4f6" },
  rewardBox: { background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, padding: 12, marginBottom: 10 },
  pill: { padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600 },
};
