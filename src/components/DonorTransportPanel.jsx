import { useEffect, useMemo, useState } from "react";
import {
  APPROVAL_STATUSES,
  ESTIMATE_DISCLAIMER,
  SCREENSHOT_EVIDENCE_NOTICE,
  TRANSPORT_OPTIONS,
  TRANSPORT_STATUSES,
  arrangeNonCabTransport,
  buildCabAppLinks,
  calculateEstimatedFare,
  canTransitionTransportStatus,
  createDonorCarpool,
  fetchCarpoolsForHospital,
  formatCurrency,
  getScreenshotSignedUrl,
  joinDonorCarpool,
  submitTransportFare,
  updateTransportStatus,
  uploadTransportScreenshot,
  validateScreenshotFile,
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

export default function DonorTransportPanel({
  bloodRequest,
  profile,
  transportRecord,
  rateCards = [],
  rateCardsError = "",
  onUpdated,
  onOpenChat,
  onClose,
}) {
  const donorId = profile?.id;
  const destination = bloodRequest
    ? `${bloodRequest.hospital}${
        bloodRequest.hospital_area ? `, ${bloodRequest.hospital_area}` : ""
      }`
    : "";

  const [option, setOption] = useState(
    transportRecord?.transport_option || TRANSPORT_OPTIONS.CAB
  );
  const [pickupLocation, setPickupLocation] = useState(
    transportRecord?.pickup_location || profile?.area || ""
  );
  const [provider, setProvider] = useState(transportRecord?.provider || "uber");
  const [vehicleCategory, setVehicleCategory] = useState(
    transportRecord?.vehicle_category || ""
  );
  const [distanceKm, setDistanceKm] = useState(
    transportRecord?.estimated_distance
      ? String(transportRecord.estimated_distance)
      : "8"
  );
  const [durationMin, setDurationMin] = useState(
    transportRecord?.estimated_duration
      ? String(transportRecord.estimated_duration)
      : "25"
  );
  const [submittedFare, setSubmittedFare] = useState(
    transportRecord?.submitted_fare
      ? String(transportRecord.submitted_fare)
      : ""
  );

  // Screenshot upload & preview
  const [screenshotFile, setScreenshotFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [existingScreenshotUrl, setExistingScreenshotUrl] = useState("");

  // Ride progress / booking details
  const [bookingDetails, setBookingDetails] = useState(
    transportRecord?.booking_details || ""
  );
  const [ownNotes, setOwnNotes] = useState("");

  // Carpool state (separate from cab booking)
  const [carpools, setCarpools] = useState([]);
  const [loadingCarpools, setLoadingCarpools] = useState(false);
  const [newCarpool, setNewCarpool] = useState({
    departure_area: profile?.area || "",
    departure_time: "",
    seats_available: 2,
    vehicle_info: "",
    notes: "",
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (transportRecord?.screenshot_path) {
      getScreenshotSignedUrl(transportRecord.screenshot_path)
        .then((url) => setExistingScreenshotUrl(url || ""))
        .catch(() => setExistingScreenshotUrl(""));
    } else {
      setExistingScreenshotUrl("");
    }
  }, [transportRecord?.screenshot_path]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const providerCards = useMemo(
    () => rateCards.filter((c) => c.provider === provider),
    [rateCards, provider]
  );

  const activeRateCard = useMemo(() => {
    if (providerCards.length === 0) return null;
    return (
      providerCards.find((c) => c.vehicle_category === vehicleCategory) ||
      providerCards[0]
    );
  }, [providerCards, vehicleCategory]);

  useEffect(() => {
    if (
      activeRateCard &&
      activeRateCard.vehicle_category !== vehicleCategory
    ) {
      setVehicleCategory(activeRateCard.vehicle_category);
    }
  }, [activeRateCard, vehicleCategory]);

  const estimate = useMemo(() => {
    if (!activeRateCard) return null;
    try {
      return calculateEstimatedFare({
        distanceKm,
        durationMin,
        rateCard: activeRateCard,
      });
    } catch {
      return null;
    }
  }, [activeRateCard, distanceKm, durationMin]);

  const olaLinks = useMemo(
    () => buildCabAppLinks("ola", pickupLocation, destination),
    [pickupLocation, destination]
  );
  const uberLinks = useMemo(
    () => buildCabAppLinks("uber", pickupLocation, destination),
    [pickupLocation, destination]
  );

  const loadCarpools = async () => {
    if (!bloodRequest?.hospital) return;
    setLoadingCarpools(true);
    try {
      const list = await fetchCarpoolsForHospital(bloodRequest.hospital);
      setCarpools(list);
    } catch {
      setCarpools([]);
    } finally {
      setLoadingCarpools(false);
    }
  };

  useEffect(() => {
    if (option === TRANSPORT_OPTIONS.CARPOOL) {
      loadCarpools();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [option, bloodRequest?.hospital]);

  const handleFileChange = (e) => {
    setError("");
    const file = e.target.files?.[0];
    if (!file) {
      setScreenshotFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
      return;
    }
    const check = validateScreenshotFile(file);
    if (!check.valid) {
      setError(check.error);
      e.target.value = "";
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setScreenshotFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleOpenCabApp = (selectedProvider) => {
    setProvider(selectedProvider);
    const links = selectedProvider === "ola" ? olaLinks : uberLinks;
    window.open(links.primaryUrl, "_blank", "noopener,noreferrer");
  };

  const handleSubmitFare = async (e) => {
    e.preventDefault();
    setError("");
    setNotice("");

    if (!estimate) {
      setError(
        "Rate card or distance/duration is missing. Please check your inputs."
      );
      return;
    }

    setBusy(true);
    try {
      let uploadedPath = null;
      if (screenshotFile) {
        uploadedPath = await uploadTransportScreenshot(
          bloodRequest.id,
          donorId,
          screenshotFile
        );
      }

      await submitTransportFare({
        bloodRequestId: bloodRequest.id,
        pickupLocation,
        provider,
        vehicleCategory: activeRateCard?.vehicle_category || null,
        estimatedDistance: estimate.distanceKm,
        estimatedDuration: estimate.durationMin,
        estimatedFare: estimate.estimatedFare,
        estimatedFareMin: estimate.minFare,
        estimatedFareMax: estimate.maxFare,
        submittedFare: Number(submittedFare),
        screenshotPath: uploadedPath,
      });

      setScreenshotFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
      setNotice(
        "Fare sent to the recipient for approval. You can book the ride once the recipient approves."
      );
      if (onUpdated) await onUpdated();
    } catch (err) {
      setError(err.message || "Could not submit fare for approval.");
    } finally {
      setBusy(false);
    }
  };

  const handleArrangeOwnOrCarpool = async (selectedOption, notesText) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await arrangeNonCabTransport(
        bloodRequest.id,
        selectedOption,
        pickupLocation || profile?.area || "Confirmed by donor",
        notesText
      );
      setNotice(
        selectedOption === TRANSPORT_OPTIONS.CARPOOL
          ? "Carpool transport confirmed!"
          : "Own transport arrangement saved!"
      );
      if (onUpdated) await onUpdated();
    } catch (err) {
      setError(err.message || "Could not save transport arrangement.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCarpool = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await createDonorCarpool({
        creatorId: donorId,
        hospital: bloodRequest.hospital,
        departureArea: newCarpool.departure_area,
        departureTime: newCarpool.departure_time,
        seatsAvailable: newCarpool.seats_available,
        vehicleInfo: newCarpool.vehicle_info,
        notes: newCarpool.notes,
      });
      await arrangeNonCabTransport(
        bloodRequest.id,
        TRANSPORT_OPTIONS.CARPOOL,
        newCarpool.departure_area,
        `Offering donor carpool (${newCarpool.seats_available} seats)`
      );
      setNotice("Donor carpool published and linked to your trip!");
      await loadCarpools();
      if (onUpdated) await onUpdated();
    } catch (err) {
      setError(err.message || "Could not create carpool.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoinCarpool = async (carpool) => {
    setError("");
    setBusy(true);
    try {
      await joinDonorCarpool(carpool.id, donorId);
      await arrangeNonCabTransport(
        bloodRequest.id,
        TRANSPORT_OPTIONS.CARPOOL,
        carpool.departure_area,
        `Joined carpool from ${carpool.departure_area} at ${formatDateTime(
          carpool.departure_time
        )}`
      );
      setNotice("Joined donor carpool!");
      await loadCarpools();
      if (onUpdated) await onUpdated();
    } catch (err) {
      setError(err.message || "Could not join carpool.");
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = async (nextStatus) => {
    if (!transportRecord?.id) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      let uploadedPath = null;
      if (screenshotFile) {
        uploadedPath = await uploadTransportScreenshot(
          bloodRequest.id,
          donorId,
          screenshotFile
        );
      }
      await updateTransportStatus(
        transportRecord.id,
        nextStatus,
        bookingDetails,
        uploadedPath
      );
      setScreenshotFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
      setNotice(`Transport status updated to "${nextStatus}".`);
      if (onUpdated) await onUpdated();
    } catch (err) {
      setError(err.message || "Could not update transport status.");
    } finally {
      setBusy(false);
    }
  };

  const currentStatus = transportRecord?.transport_status || "Not Arranged";
  const approvalStatus = transportRecord?.approval_status;
  const statusHistory = Array.isArray(transportRecord?.status_history)
    ? transportRecord.status_history
    : [];

  return (
    <div className="bb-tr-panel">
      <div className="bb-tr-head">
        <div>
          <span className="bb-tr-eyebrow">Donor Transport Coordination</span>
          <h3>Travel to {bloodRequest?.hospital}</h3>
          <p className="bb-mu">
            Destination: <b>{destination}</b>
          </p>
        </div>
        <div className="bb-actions">
          <span className={`bb-tr-status-pill st-${currentStatus.toLowerCase().replace(/\s+/g, "-")}`}>
            {currentStatus}
          </span>
          {onClose && (
            <button
              type="button"
              className="bb-btn-ghost"
              onClick={onClose}
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* Transparency & Business Rules Banner */}
      <div className="bb-tr-notice-box">
        <strong>Fare Transparency &amp; Donation Policy:</strong> Donors never
        receive payment for donating blood. Travel coordination is separate.
        BloodBridge does not collect or hold cab payments — you book and pay
        the cab provider directly after the recipient approves your quoted fare.
      </div>

      {error && <div className="bb-msg-err">{error}</div>}
      {notice && <div className="bb-msg-ok">{notice}</div>}

      {/* Current Approval & Status Summary */}
      {transportRecord && (
        <div className="bb-tr-summary-card">
          <div className="bb-tr-summary-grid">
            <div>
              <span className="bb-mu">Transport Status</span>
              <div>
                <b>{currentStatus}</b>
              </div>
            </div>
            {transportRecord.transport_option === "cab" && (
              <>
                <div>
                  <span className="bb-mu">Recipient Fare Decision</span>
                  <div>
                    <b>
                      {approvalStatus === APPROVAL_STATUSES.APPROVED
                        ? "Approved ✓"
                        : approvalStatus === APPROVAL_STATUSES.DECLINED
                        ? "Declined"
                        : approvalStatus ===
                          APPROVAL_STATUSES.CLARIFICATION_REQUESTED
                        ? "Clarification Requested"
                        : "Awaiting Recipient Approval"}
                    </b>
                  </div>
                </div>
                <div>
                  <span className="bb-mu">Submitted Fare</span>
                  <div>
                    <b>{formatCurrency(transportRecord.submitted_fare)}</b>{" "}
                    <span className="bb-mu">
                      ({transportRecord.provider?.toUpperCase()})
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          {approvalStatus === APPROVAL_STATUSES.CLARIFICATION_REQUESTED &&
            transportRecord.clarification_note && (
              <div className="bb-msg-warn" style={{ marginTop: "10px" }}>
                <b>Recipient asked for clarification:</b>{" "}
                {transportRecord.clarification_note}
                {onOpenChat && (
                  <button
                    type="button"
                    className="bb-btn-ghost"
                    style={{ marginLeft: "10px" }}
                    onClick={onOpenChat}
                  >
                    Reply in Chat
                  </button>
                )}
              </div>
            )}

          {approvalStatus === APPROVAL_STATUSES.DECLINED && (
            <div className="bb-msg-err" style={{ marginTop: "10px" }}>
              The recipient declined the previous fare quote. You can submit a
              new quote below or choose another transport option.
            </div>
          )}

          {/* Ride Progress Controls */}
          <div className="bb-tr-progress-controls">
            <div className="bb-tr-step-bar">
              {TRANSPORT_STATUSES.filter((s) => s !== "Cancelled").map((st) => {
                const active = st === currentStatus;
                return (
                  <span
                    key={st}
                    className={`bb-tr-step ${active ? "active" : ""}`}
                  >
                    {st}
                  </span>
                );
              })}
            </div>

            {currentStatus !== "Cancelled" &&
              currentStatus !== "Donor Arrived" && (
                <div className="bb-tr-actions-row">
                  <input
                    className="bb-in"
                    placeholder="Optional booking / trip details to share with recipient (e.g. cab ETA, gate)"
                    value={bookingDetails}
                    onChange={(e) => setBookingDetails(e.target.value)}
                  />
                  <div className="bb-actions">
                    {["Ride Booked", "Donor En Route", "Donor Arrived", "Cancelled"].map(
                      (nextSt) => {
                        const allowed = canTransitionTransportStatus(
                          currentStatus,
                          nextStatusOr(nextSt),
                          {
                            transportOption: transportRecord.transport_option,
                            approvalStatus,
                            actorRole: "donor",
                          }
                        );
                        if (!allowed) return null;
                        return (
                          <button
                            key={nextSt}
                            type="button"
                            disabled={busy}
                            className={
                              nextSt === "Cancelled"
                                ? "bb-btn-no"
                                : nextSt === "Donor Arrived"
                                ? "bb-btn-ok"
                                : "rd-btn sm"
                            }
                            onClick={() => handleStatusUpdate(nextSt)}
                          >
                            Mark {nextSt}
                          </button>
                        );
                      }
                    )}
                  </div>
                </div>
              )}
          </div>
        </div>
      )}

      {/* Three Transport Options */}
      <div className="bb-tr-options">
        <button
          type="button"
          className={`bb-tr-opt ${
            option === TRANSPORT_OPTIONS.CAB ? "on" : ""
          }`}
          onClick={() => setOption(TRANSPORT_OPTIONS.CAB)}
        >
          <strong>Book a Cab</strong>
          <span>Ola or Uber with fare approval</span>
        </button>
        <button
          type="button"
          className={`bb-tr-opt ${
            option === TRANSPORT_OPTIONS.CARPOOL ? "on" : ""
          }`}
          onClick={() => setOption(TRANSPORT_OPTIONS.CARPOOL)}
        >
          <strong>Find a Donor Carpool</strong>
          <span>Match donors going to this hospital</span>
        </button>
        <button
          type="button"
          className={`bb-tr-opt ${
            option === TRANSPORT_OPTIONS.OWN ? "on" : ""
          }`}
          onClick={() => setOption(TRANSPORT_OPTIONS.OWN)}
        >
          <strong>Arrange Own Transport</strong>
          <span>Personal vehicle or public transit</span>
        </button>
      </div>

      {/* OPTION 1: BOOK A CAB */}
      {option === TRANSPORT_OPTIONS.CAB && (
        <form className="bb-tr-section" onSubmit={handleSubmitFare}>
          <div className="bb-tr-two-col">
            <label className="bb-lbl">
              Destination (Recipient&apos;s Hospital)
              <input className="bb-in" value={destination} readOnly />
            </label>
            <label className="bb-lbl">
              Confirm Pickup Location
              <input
                className="bb-in"
                required
                placeholder="Enter your pickup area / landmark"
                value={pickupLocation}
                onChange={(e) => setPickupLocation(e.target.value)}
              />
            </label>
          </div>

          {/* Configurable Rate Card Selection */}
          <div className="bb-tr-two-col">
            <label className="bb-lbl">
              Cab Provider
              <select
                className="bb-in"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              >
                <option value="uber">Uber</option>
                <option value="ola">Ola</option>
              </select>
            </label>
            <label className="bb-lbl">
              Vehicle Category (Configurable Rate Card)
              <select
                className="bb-in"
                value={activeRateCard?.vehicle_category || ""}
                onChange={(e) => setVehicleCategory(e.target.value)}
                disabled={providerCards.length === 0}
              >
                {providerCards.length === 0 ? (
                  <option value="">No active rate cards in Supabase</option>
                ) : (
                  providerCards.map((c) => (
                    <option key={c.id} value={c.vehicle_category}>
                      {c.display_name}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          {rateCardsError && (
            <div className="bb-msg-warn">
              Could not load Supabase rate cards: {rateCardsError}
            </div>
          )}

          <div className="bb-tr-two-col">
            <label className="bb-lbl">
              Estimated Distance (km)
              <input
                className="bb-in"
                type="number"
                step="0.1"
                min="0.5"
                required
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
              />
            </label>
            <label className="bb-lbl">
              Estimated Travel Time (minutes)
              <input
                className="bb-in"
                type="number"
                step="1"
                min="1"
                required
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
              />
            </label>
          </div>

          {/* Fare Estimation Formula Breakdown */}
          {estimate && (
            <div className="bb-tr-estimate-box">
              <div className="bb-tr-estimate-top">
                <div>
                  <span className="bb-mu">Approximate Estimated Fare</span>
                  <div className="bb-tr-est-price">
                    {formatCurrency(estimate.estimatedFare, estimate.currency)}
                  </div>
                  <div className="bb-mu">
                    Estimated Range:{" "}
                    <b>
                      {formatCurrency(estimate.minFare, estimate.currency)} –{" "}
                      {formatCurrency(estimate.maxFare, estimate.currency)}
                    </b>
                  </div>
                </div>
                <div className="bb-tr-est-meta">
                  <div>
                    Distance: <b>{estimate.distanceKm} km</b>
                  </div>
                  <div>
                    Duration: <b>{estimate.durationMin} mins</b>
                  </div>
                </div>
              </div>

              <div className="bb-tr-breakdown">
                <div>
                  <span>Base Fare</span>
                  <b>{formatCurrency(estimate.baseFare, estimate.currency)}</b>
                </div>
                <div>
                  <span>
                    Distance ({estimate.distanceKm} km ×{" "}
                    {formatCurrency(estimate.ratePerKm, estimate.currency)}/km)
                  </span>
                  <b>
                    {formatCurrency(estimate.distanceCharge, estimate.currency)}
                  </b>
                </div>
                <div>
                  <span>
                    Travel Time ({estimate.durationMin} min ×{" "}
                    {formatCurrency(estimate.ratePerMin, estimate.currency)}
                    /min)
                  </span>
                  <b>
                    {formatCurrency(estimate.timeCharge, estimate.currency)}
                  </b>
                </div>
                <div>
                  <span>Additional Charges (Sample)</span>
                  <b>
                    {formatCurrency(
                      estimate.additionalCharges,
                      estimate.currency
                    )}
                  </b>
                </div>
              </div>

              <div className="bb-tr-disclaimer">{ESTIMATE_DISCLAIMER}</div>
            </div>
          )}

          {/* Open in Ola / Open in Uber */}
          <div className="bb-tr-cab-launch">
            <div className="bb-mu" style={{ marginBottom: "8px" }}>
              Step 1: Open Ola or Uber to check the live fare in the provider
              app.
            </div>
            <div className="bb-actions">
              <button
                type="button"
                className="bb-tr-ola-btn"
                onClick={() => handleOpenCabApp("ola")}
              >
                Open in Ola
              </button>
              <button
                type="button"
                className="bb-tr-uber-btn"
                onClick={() => handleOpenCabApp("uber")}
              >
                Open in Uber
              </button>
            </div>
            <div className="bb-tr-fallback-links">
              <span className="bb-mu">Fallback if app link doesn&apos;t open:</span>{" "}
              <a
                href={olaLinks.fallbackUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {olaLinks.fallbackLabel}
              </a>{" "}
              •{" "}
              <a
                href={uberLinks.fallbackUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {uberLinks.fallbackLabel}
              </a>
            </div>
          </div>

          {/* Enter Fare Shown in Cab App + Optional Screenshot */}
          <div className="bb-tr-quote-box">
            <label className="bb-lbl">
              Enter Fare Shown in Cab App (₹)
              <input
                className="bb-in"
                type="number"
                step="1"
                min="1"
                required
                placeholder="e.g. 245"
                value={submittedFare}
                onChange={(e) => setSubmittedFare(e.target.value)}
              />
            </label>

            <div className="bb-lbl">
              <span>Upload Fare Screenshot (Optional — JPG, PNG, WEBP)</span>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="bb-in"
              />
              <span className="bb-mu" style={{ fontSize: "12px" }}>
                {SCREENSHOT_EVIDENCE_NOTICE}
              </span>
            </div>

            {(previewUrl || existingScreenshotUrl) && (
              <div className="bb-tr-preview-wrap">
                <div className="bb-mu" style={{ marginBottom: "6px" }}>
                  {previewUrl
                    ? "Screenshot Preview (Ready to Submit):"
                    : `Uploaded Screenshot (${formatDateTime(
                        transportRecord?.screenshot_uploaded_at
                      )}):`}
                </div>
                <img
                  src={previewUrl || existingScreenshotUrl}
                  alt="Cab fare screenshot preview"
                  className="bb-tr-preview-img"
                />
              </div>
            )}

            <button type="submit" className="rd-btn" disabled={busy}>
              {busy ? "Sending..." : "Send Fare for Recipient Approval"}
            </button>
          </div>
        </form>
      )}

      {/* OPTION 2: FIND A DONOR CARPOOL (Separate from cab booking) */}
      {option === TRANSPORT_OPTIONS.CARPOOL && (
        <div className="bb-tr-section">
          <div className="bb-tr-notice-box">
            Donor carpooling is separate from cab booking and requires no fare
            approval. Match with other donors travelling to{" "}
            <b>{bloodRequest?.hospital}</b>.
          </div>

          <h4>Available Donor Carpools</h4>
          {loadingCarpools ? (
            <p className="bb-mu">Searching carpools...</p>
          ) : carpools.length === 0 ? (
            <p className="bb-mu">
              No open donor carpools for this hospital yet. Offer one below!
            </p>
          ) : (
            <div className="bb-tr-carpool-list">
              {carpools.map((cp) => {
                const alreadyJoined =
                  cp.creator_id === donorId ||
                  (cp.members || []).some((m) => m.donor_id === donorId);
                return (
                  <div className="bb-donor-row" key={cp.id}>
                    <div>
                      <b>{cp.creator?.full_name || "Donor"}</b> • From{" "}
                      <b>{cp.departure_area}</b>
                      <div className="bb-mu">
                        Departure: {formatDateTime(cp.departure_time)} • Seats:{" "}
                        {cp.seats_available}
                        {cp.vehicle_info ? ` • ${cp.vehicle_info}` : ""}
                      </div>
                      {cp.notes && <div className="bb-mu">{cp.notes}</div>}
                    </div>
                    <button
                      type="button"
                      className="bb-btn-ok"
                      disabled={busy || alreadyJoined}
                      onClick={() => handleJoinCarpool(cp)}
                    >
                      {alreadyJoined ? "Joined ✓" : "Join Carpool"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <form
            className="bb-form"
            style={{ marginTop: "14px" }}
            onSubmit={handleCreateCarpool}
          >
            <h4>Or Offer a Donor Carpool</h4>
            <div className="bb-tr-two-col">
              <input
                className="bb-in"
                required
                placeholder="Departure Area"
                value={newCarpool.departure_area}
                onChange={(e) =>
                  setNewCarpool({
                    ...newCarpool,
                    departure_area: e.target.value,
                  })
                }
              />
              <input
                className="bb-in"
                type="datetime-local"
                required
                value={newCarpool.departure_time}
                onChange={(e) =>
                  setNewCarpool({
                    ...newCarpool,
                    departure_time: e.target.value,
                  })
                }
              />
            </div>
            <div className="bb-tr-two-col">
              <input
                className="bb-in"
                type="number"
                min="1"
                max="6"
                placeholder="Seats available"
                value={newCarpool.seats_available}
                onChange={(e) =>
                  setNewCarpool({
                    ...newCarpool,
                    seats_available: e.target.value,
                  })
                }
              />
              <input
                className="bb-in"
                placeholder="Vehicle info (optional)"
                value={newCarpool.vehicle_info}
                onChange={(e) =>
                  setNewCarpool({
                    ...newCarpool,
                    vehicle_info: e.target.value,
                  })
                }
              />
            </div>
            <button type="submit" className="rd-btn sm" disabled={busy}>
              Publish Donor Carpool
            </button>
          </form>
        </div>
      )}

      {/* OPTION 3: ARRANGE OWN TRANSPORT */}
      {option === TRANSPORT_OPTIONS.OWN && (
        <div className="bb-tr-section">
          <p className="bb-mu">
            Using your own vehicle or public transport? Confirm below so the
            recipient can track your arrival status without cab fare approval.
          </p>
          <div className="bb-tr-two-col">
            <label className="bb-lbl">
              Starting Area
              <input
                className="bb-in"
                placeholder="Your starting area"
                value={pickupLocation}
                onChange={(e) => setPickupLocation(e.target.value)}
              />
            </label>
            <label className="bb-lbl">
              Trip Note (Optional)
              <input
                className="bb-in"
                placeholder="e.g. Coming on two-wheeler, ETA 20 mins"
                value={ownNotes}
                onChange={(e) => setOwnNotes(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            className="rd-btn sm"
            disabled={busy}
            onClick={() =>
              handleArrangeOwnOrCarpool(TRANSPORT_OPTIONS.OWN, ownNotes)
            }
          >
            Confirm Own Transport
          </button>
        </div>
      )}

      {/* Status History Timeline */}
      {statusHistory.length > 0 && (
        <div className="bb-tr-history">
          <h4>Status History</h4>
          <ul>
            {statusHistory.map((item, idx) => (
              <li key={idx}>
                <b>{item.status}</b> —{" "}
                <span className="bb-mu">{formatDateTime(item.changed_at)}</span>
                {item.note ? ` • ${item.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function nextStatusOr(s) {
  return s;
}
