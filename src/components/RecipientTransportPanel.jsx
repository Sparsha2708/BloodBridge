import { useEffect, useState } from "react";
import {
  APPROVAL_STATUSES,
  ESTIMATE_DISCLAIMER,
  SCREENSHOT_EVIDENCE_NOTICE,
  formatCurrency,
  getScreenshotSignedUrl,
  respondToTransportFare,
  sendClarificationChatMessage,
} from "../services/transportService.js";

const formatDateTime = (iso) => {
  if (!iso) return "—";
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
};

function TransportCard({ item, onUpdated, onOpenChat }) {
  const [screenshotUrl, setScreenshotUrl] = useState("");
  const [showScreenshot, setShowScreenshot] = useState(false);
  const [clarifyOpen, setClarifyOpen] = useState(false);
  const [clarifyText, setClarifyText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (item.screenshot_path) {
      getScreenshotSignedUrl(item.screenshot_path)
        .then((url) => setScreenshotUrl(url || ""))
        .catch(() => setScreenshotUrl(""));
    } else {
      setScreenshotUrl("");
    }
  }, [item.screenshot_path]);

  const handleDecision = async (decision, note = null) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await respondToTransportFare(item.id, decision, note);
      if (decision === APPROVAL_STATUSES.CLARIFICATION_REQUESTED && note) {
        try {
          await sendClarificationChatMessage(
            item.blood_request_id,
            item.donor_id,
            note
          );
        } catch {
          // Chat thread may not exist yet; status & note are still saved on transport_requests
        }
      }
      setClarifyOpen(false);
      setClarifyText("");
      setNotice(
        decision === APPROVAL_STATUSES.APPROVED
          ? "Fare approved! The donor has been notified."
          : decision === APPROVAL_STATUSES.DECLINED
          ? "Fare declined. The donor can submit a new quote or choose another option."
          : "Clarification request sent to the donor."
      );
      if (onUpdated) await onUpdated();
    } catch (err) {
      setError(err.message || "Could not process decision.");
    } finally {
      setBusy(false);
    }
  };

  const canRespond =
    item.transport_option === "cab" &&
    (item.approval_status === APPROVAL_STATUSES.PENDING ||
      item.approval_status === APPROVAL_STATUSES.CLARIFICATION_REQUESTED);

  const history = Array.isArray(item.status_history) ? item.status_history : [];

  return (
    <div className="bb-tr-recipient-card">
      <div className="bb-tr-head">
        <div>
          <span className="bb-tr-eyebrow">
            {item.transport_option === "cab"
              ? `Cab (${item.provider?.toUpperCase() || "Cab"}${
                  item.vehicle_category ? ` • ${item.vehicle_category}` : ""
                })`
              : item.transport_option === "carpool"
              ? "Donor Carpool"
              : "Own Transport"}
          </span>
          <h4>{item.donor?.full_name || "Donor"}</h4>
          <div className="bb-mu">
            Pickup: <b>{item.pickup_location}</b> → Destination:{" "}
            <b>{item.destination}</b>
          </div>
        </div>
        <span
          className={`bb-tr-status-pill st-${item.transport_status
            .toLowerCase()
            .replace(/\s+/g, "-")}`}
        >
          {item.transport_status}
        </span>
      </div>

      {error && <div className="bb-msg-err">{error}</div>}
      {notice && <div className="bb-msg-ok">{notice}</div>}

      {item.transport_option === "cab" && (
        <>
          <div className="bb-tr-compare-grid">
            <div className="bb-tr-compare-box highlight">
              <span className="bb-mu">Donor-Submitted Fare</span>
              <div className="bb-tr-est-price">
                {formatCurrency(item.submitted_fare)}
              </div>
              <div className="bb-mu" style={{ fontSize: "12px" }}>
                Submitted {formatDateTime(item.fare_submitted_at)} •{" "}
                {item.provider?.toUpperCase()} (Not provider-confirmed)
              </div>
            </div>
            <div className="bb-tr-compare-box">
              <span className="bb-mu">BloodBridge Estimated Fare</span>
              <div className="bb-tr-est-price muted">
                {formatCurrency(item.estimated_fare)}
              </div>
              <div className="bb-mu" style={{ fontSize: "12px" }}>
                Range: {formatCurrency(item.estimated_fare_min)} –{" "}
                {formatCurrency(item.estimated_fare_max)} •{" "}
                {item.estimated_distance} km / {item.estimated_duration} mins
              </div>
            </div>
          </div>

          <div className="bb-tr-disclaimer" style={{ marginTop: "8px" }}>
            {ESTIMATE_DISCLAIMER}
          </div>
        </>
      )}

      {item.booking_details && (
        <div className="bb-note" style={{ marginTop: "10px" }}>
          <b>Donor Trip Details:</b> {item.booking_details}
        </div>
      )}

      {item.screenshot_path && (
        <div className="bb-tr-evidence-box">
          <div className="bb-tr-evidence-head">
            <div>
              <b>Fare Screenshot Attached</b>
              <div className="bb-mu" style={{ fontSize: "12px" }}>
                Uploaded {formatDateTime(item.screenshot_uploaded_at)} •{" "}
                {SCREENSHOT_EVIDENCE_NOTICE}
              </div>
            </div>
            <button
              type="button"
              className="bb-btn-ghost"
              onClick={() => setShowScreenshot((v) => !v)}
            >
              {showScreenshot ? "Hide Screenshot" : "View Screenshot"}
            </button>
          </div>
          {showScreenshot && screenshotUrl && (
            <img
              src={screenshotUrl}
              alt="Donor-uploaded cab fare screenshot"
              className="bb-tr-preview-img"
              style={{ marginTop: "10px" }}
            />
          )}
        </div>
      )}

      {canRespond && (
        <div className="bb-tr-recipient-actions">
          <div className="bb-actions">
            <button
              type="button"
              className="bb-btn-ok"
              disabled={busy}
              onClick={() => handleDecision(APPROVAL_STATUSES.APPROVED)}
            >
              Accept Fare
            </button>
            <button
              type="button"
              className="bb-btn-ghost"
              disabled={busy}
              onClick={() => setClarifyOpen((v) => !v)}
            >
              Request Clarification
            </button>
            <button
              type="button"
              className="bb-btn-no"
              disabled={busy}
              onClick={() =>
                handleDecision(
                  APPROVAL_STATUSES.DECLINED,
                  "Recipient declined the proposed fare"
                )
              }
            >
              Decline Fare
            </button>
            {onOpenChat && (
              <button
                type="button"
                className="bb-btn-ghost"
                onClick={() => onOpenChat(item)}
              >
                Open Chat
              </button>
            )}
          </div>

          {clarifyOpen && (
            <div className="bb-tr-clarify-form">
              <textarea
                className="bb-in"
                rows={2}
                placeholder="Ask the donor to explain or update the fare (also sent to request chat)..."
                value={clarifyText}
                onChange={(e) => setClarifyText(e.target.value)}
              />
              <div className="bb-actions">
                <button
                  type="button"
                  className="rd-btn sm"
                  disabled={busy || !clarifyText.trim()}
                  onClick={() =>
                    handleDecision(
                      APPROVAL_STATUSES.CLARIFICATION_REQUESTED,
                      clarifyText.trim()
                    )
                  }
                >
                  Send Clarification Request
                </button>
                <button
                  type="button"
                  className="bb-btn-ghost"
                  onClick={() => setClarifyOpen(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="bb-tr-history">
          <details>
            <summary className="bb-mu" style={{ cursor: "pointer" }}>
              Transport Timeline ({history.length} updates)
            </summary>
            <ul>
              {history.map((h, i) => (
                <li key={i}>
                  <b>{h.status}</b> —{" "}
                  <span className="bb-mu">{formatDateTime(h.changed_at)}</span>
                  {h.note ? ` • ${h.note}` : ""}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </div>
  );
}

export default function RecipientTransportPanel({
  transportItems = [],
  onUpdated,
  onOpenChat,
}) {
  if (!transportItems.length) {
    return (
      <div className="bb-card">
        <h3>Donor Transport Coordination</h3>
        <p className="bb-mu">
          No donors have submitted transport details or cab fare quotes for this
          request yet.
        </p>
      </div>
    );
  }

  return (
    <div className="bb-card">
      <div style={{ marginBottom: "12px" }}>
        <h3 style={{ margin: 0 }}>
          Donor Transport &amp; Fare Approval ({transportItems.length})
        </h3>
        <p className="bb-mu" style={{ margin: "4px 0 0" }}>
          Review donor-submitted cab fares before they book. You approve the
          proposed fare; the donor books and pays the cab provider directly.
        </p>
      </div>
      <div className="bb-tr-recipient-list">
        {transportItems.map((item) => (
          <TransportCard
            key={item.id}
            item={item}
            onUpdated={onUpdated}
            onOpenChat={onOpenChat}
          />
        ))}
      </div>
    </div>
  );
}
