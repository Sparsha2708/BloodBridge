import { supabase } from "../../supbaseClient.js";

export const TRANSPORT_OPTIONS = {
  CAB: "cab",
  CARPOOL: "carpool",
  OWN: "own",
};

export const TRANSPORT_STATUSES = [
  "Not Arranged",
  "Awaiting Fare Approval",
  "Fare Approved",
  "Ride Booked",
  "Donor En Route",
  "Donor Arrived",
  "Cancelled",
];

export const APPROVAL_STATUSES = {
  NOT_REQUIRED: "not_required",
  PENDING: "pending",
  APPROVED: "approved",
  DECLINED: "declined",
  CLARIFICATION_REQUESTED: "clarification_requested",
};

export const ALLOWED_SCREENSHOT_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
];
export const ALLOWED_SCREENSHOT_EXT = ["jpg", "jpeg", "png", "webp"];
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024; // 5 MB

export const ESTIMATE_DISCLAIMER =
  "BloodBridge Estimate – Not an official Ola/Uber quote. Actual fare may vary depending on availability, demand, traffic and provider pricing.";

export const SCREENSHOT_EVIDENCE_NOTICE =
  "Supporting evidence only — not independently verified by BloodBridge. The amount shown is donor-submitted, not a provider-confirmed booking.";

/**
 * Calculate approximate fare using BloodBridge's transparent formula:
 * Estimated Fare = Base Fare + (Distance * Rate per KM) + (Travel Time * Rate per Minute) + Additional Charges
 */
export function calculateEstimatedFare({
  distanceKm,
  durationMin,
  rateCard,
}) {
  if (!rateCard) {
    throw new Error("A rate card must be selected to calculate an estimate.");
  }
  const dist = Number(distanceKm);
  const dur = Number(durationMin);
  if (!Number.isFinite(dist) || dist <= 0) {
    throw new Error("Distance must be a positive number in kilometres.");
  }
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error("Estimated travel time must be a positive number in minutes.");
  }

  const baseFare = Number(rateCard.base_fare) || 0;
  const ratePerKm = Number(rateCard.rate_per_km) || 0;
  const ratePerMin = Number(rateCard.rate_per_min) || 0;
  const additionalCharges = Number(rateCard.additional_charges) || 0;
  const variancePct =
    Number.isFinite(Number(rateCard.range_variance_pct))
      ? Number(rateCard.range_variance_pct)
      : 0.15;

  const distanceCharge = Math.round(dist * ratePerKm * 100) / 100;
  const timeCharge = Math.round(dur * ratePerMin * 100) / 100;
  const estimatedFare =
    Math.round((baseFare + distanceCharge + timeCharge + additionalCharges) * 100) /
    100;

  const minFare = Math.max(
    baseFare,
    Math.round(estimatedFare * (1 - variancePct) * 100) / 100
  );
  const maxFare = Math.round(estimatedFare * (1 + variancePct) * 100) / 100;

  return {
    baseFare,
    distanceKm: Math.round(dist * 100) / 100,
    durationMin: Math.round(dur * 100) / 100,
    ratePerKm,
    ratePerMin,
    additionalCharges,
    distanceCharge,
    timeCharge,
    estimatedFare,
    minFare,
    maxFare,
    currency: rateCard.currency || "INR",
    isSample: Boolean(rateCard.is_sample),
  };
}

/**
 * Build official deep/web links and manual fallbacks for Ola & Uber.
 */
export function buildCabAppLinks(provider, pickupLocation, destination) {
  const pickup = (pickupLocation || "").trim();
  const dest = (destination || "").trim();

  if (provider === "uber") {
    const params = new URLSearchParams({
      action: "setPickup",
      pickup: "my_location",
    });
    if (dest) {
      params.set("dropoff[formatted_address]", dest);
      params.set("dropoff[nickname]", dest);
    }
    if (pickup) {
      params.set("pickup[formatted_address]", pickup);
    }
    return {
      label: "Open in Uber",
      primaryUrl: `https://m.uber.com/ul/?${params.toString()}`,
      fallbackUrl: "https://m.uber.com/",
      fallbackLabel: "Open Uber Website Manually",
    };
  }

  // Ola
  const olaParams = new URLSearchParams();
  if (pickup) olaParams.set("pickup_name", pickup);
  if (dest) olaParams.set("drop_name", dest);
  return {
    label: "Open in Ola",
    primaryUrl: `https://book.olacabs.com/?${olaParams.toString()}`,
    nativeUrl: "olacabs://app/launch",
    fallbackUrl: "https://www.olacabs.com/",
    fallbackLabel: "Open Ola Website Manually",
  };
}

/**
 * Validate screenshot file type (JPG, JPEG, PNG, WEBP) and size (<= 5MB).
 */
export function validateScreenshotFile(file) {
  if (!file) return { valid: true };
  const ext = (file.name || "").split(".").pop()?.toLowerCase() || "";
  if (!ALLOWED_SCREENSHOT_EXT.includes(ext)) {
    return {
      valid: false,
      error: "Unsupported file extension. Please upload JPG, JPEG, PNG, or WEBP.",
    };
  }
  if (file.type && !ALLOWED_SCREENSHOT_MIME.includes(file.type.toLowerCase())) {
    return {
      valid: false,
      error: "Unsupported image format. Allowed formats: JPG, JPEG, PNG, WEBP.",
    };
  }
  if (file.size > MAX_SCREENSHOT_BYTES) {
    return {
      valid: false,
      error: "Screenshot must be 5 MB or smaller.",
    };
  }
  return { valid: true };
}

/**
 * Validate donor fare submission inputs before calling backend RPC.
 */
export function validateFareSubmission({
  pickupLocation,
  provider,
  distanceKm,
  durationMin,
  submittedFare,
}) {
  if (!pickupLocation || pickupLocation.trim().length < 2) {
    return "Please enter and confirm your pickup location.";
  }
  if (provider !== "ola" && provider !== "uber") {
    return "Please select Ola or Uber.";
  }
  if (!Number.isFinite(Number(distanceKm)) || Number(distanceKm) <= 0) {
    return "Please enter an estimated distance greater than 0 km.";
  }
  if (!Number.isFinite(Number(durationMin)) || Number(durationMin) <= 0) {
    return "Please enter an estimated travel time greater than 0 minutes.";
  }
  if (!Number.isFinite(Number(submittedFare)) || Number(submittedFare) <= 0) {
    return "Please enter the actual fare shown in the cab app (greater than 0).";
  }
  return null;
}

/**
 * Client-side mirror of backend status transition rules.
 */
export function canTransitionTransportStatus(
  currentStatus,
  nextStatus,
  { transportOption, approvalStatus, actorRole }
) {
  if (!TRANSPORT_STATUSES.includes(nextStatus)) return false;
  if (currentStatus === "Cancelled" || currentStatus === "Donor Arrived") {
    return false;
  }
  if (nextStatus === "Fare Approved" || nextStatus === "Awaiting Fare Approval") {
    return false; // Only via fare submission / recipient approval RPC
  }
  if (nextStatus !== "Cancelled" && actorRole !== "donor") {
    return false;
  }
  if (
    transportOption === "cab" &&
    ["Ride Booked", "Donor En Route", "Donor Arrived"].includes(nextStatus) &&
    approvalStatus !== "approved"
  ) {
    return false;
  }
  if (
    nextStatus === "Donor En Route" &&
    !["Fare Approved", "Ride Booked"].includes(currentStatus)
  ) {
    return false;
  }
  if (
    nextStatus === "Donor Arrived" &&
    !["Fare Approved", "Ride Booked", "Donor En Route"].includes(currentStatus)
  ) {
    return false;
  }
  return true;
}

export function formatCurrency(amount, currency = "INR") {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return "—";
  }
  const symbol = currency === "INR" ? "₹" : `${currency} `;
  return `${symbol}${Number(amount).toFixed(0)}`;
}

// ============================================================================
// SUPABASE API FUNCTIONS
// ============================================================================

export async function fetchRateCards() {
  const { data, error } = await supabase
    .from("transport_rate_cards")
    .select("*")
    .eq("is_active", true)
    .order("provider", { ascending: true })
    .order("base_fare", { ascending: true });

  if (error) throw error;
  return data || [];
}

export async function fetchTransportRequestsForUser(userId) {
  const { data, error } = await supabase
    .from("transport_requests")
    .select(
      "*, donor:profiles!donor_id(id, full_name, phone, area, blood_group), recipient:profiles!recipient_id(id, full_name, phone), blood_request:blood_requests!blood_request_id(id, hospital, hospital_area, patient_name, blood_group, status)"
    )
    .or(`donor_id.eq.${userId},recipient_id.eq.${userId}`)
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function uploadTransportScreenshot(bloodRequestId, donorId, file) {
  const check = validateScreenshotFile(file);
  if (!check.valid) throw new Error(check.error);

  const safeName = (file.name || "fare.png").replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${bloodRequestId}/${donorId}/${Date.now()}_${safeName}`;

  const { error } = await supabase.storage
    .from("transport-screenshots")
    .upload(path, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type || undefined,
    });

  if (error) throw error;
  return path;
}

export async function getScreenshotSignedUrl(path) {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from("transport-screenshots")
    .createSignedUrl(path, 3600);
  if (error) throw error;
  return data?.signedUrl || null;
}

export async function submitTransportFare({
  bloodRequestId,
  pickupLocation,
  provider,
  vehicleCategory,
  estimatedDistance,
  estimatedDuration,
  estimatedFare,
  estimatedFareMin,
  estimatedFareMax,
  submittedFare,
  screenshotPath = null,
}) {
  const validationErr = validateFareSubmission({
    pickupLocation,
    provider,
    distanceKm: estimatedDistance,
    durationMin: estimatedDuration,
    submittedFare,
  });
  if (validationErr) throw new Error(validationErr);

  const { data, error } = await supabase.rpc("submit_transport_fare", {
    p_blood_request_id: bloodRequestId,
    p_pickup_location: pickupLocation.trim(),
    p_provider: provider,
    p_vehicle_category: vehicleCategory || null,
    p_estimated_distance: Number(estimatedDistance),
    p_estimated_duration: Number(estimatedDuration),
    p_estimated_fare: Number(estimatedFare),
    p_estimated_fare_min: Number(estimatedFareMin),
    p_estimated_fare_max: Number(estimatedFareMax),
    p_submitted_fare: Number(submittedFare),
    p_screenshot_path: screenshotPath,
  });

  if (error) throw error;
  return data;
}

export async function respondToTransportFare(transportId, decision, note = null) {
  const { data, error } = await supabase.rpc("respond_to_transport_fare", {
    p_transport_id: transportId,
    p_decision: decision,
    p_note: note,
  });
  if (error) throw error;
  return data;
}

export async function updateTransportStatus(
  transportId,
  newStatus,
  bookingDetails = null,
  screenshotPath = null
) {
  const { data, error } = await supabase.rpc("update_transport_status", {
    p_transport_id: transportId,
    p_new_status: newStatus,
    p_booking_details: bookingDetails,
    p_screenshot_path: screenshotPath,
  });
  if (error) throw error;
  return data;
}

export async function arrangeNonCabTransport(
  bloodRequestId,
  option,
  pickupLocation,
  notes = null
) {
  const { data, error } = await supabase.rpc("arrange_non_cab_transport", {
    p_blood_request_id: bloodRequestId,
    p_option: option,
    p_pickup_location: pickupLocation,
    p_notes: notes,
  });
  if (error) throw error;
  return data;
}

export async function sendClarificationChatMessage(
  bloodRequestId,
  donorId,
  messageText
) {
  const clean = (messageText || "").trim();
  if (!clean) return;

  const { data: convo, error: convoErr } = await supabase
    .from("conversations")
    .select("id")
    .eq("request_id", bloodRequestId)
    .eq("donor_id", donorId)
    .maybeSingle();

  if (convoErr) throw convoErr;
  if (!convo?.id) {
    throw new Error(
      "No chat thread exists yet for this donor. Ask the donor to accept the request first."
    );
  }

  const { error: msgErr } = await supabase.from("messages").insert({
    conversation_id: convo.id,
    body: `[Transport Fare Clarification] ${clean}`,
  });
  if (msgErr) throw msgErr;
  return convo.id;
}

// Carpool helpers (kept strictly separate from cab booking)
export async function fetchCarpoolsForHospital(hospital) {
  let query = supabase
    .from("donor_carpools")
    .select(
      "*, creator:profiles!creator_id(id, full_name, area, phone), members:donor_carpool_members(donor_id, donor:profiles!donor_id(full_name))"
    )
    .eq("status", "open")
    .order("departure_time", { ascending: true });

  if (hospital) {
    query = query.ilike("hospital", `%${hospital}%`);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function createDonorCarpool({
  creatorId,
  hospital,
  departureArea,
  departureTime,
  seatsAvailable,
  vehicleInfo,
  notes,
}) {
  const { data, error } = await supabase
    .from("donor_carpools")
    .insert({
      creator_id: creatorId,
      hospital: hospital.trim(),
      departure_area: departureArea.trim(),
      departure_time: new Date(departureTime).toISOString(),
      seats_available: Number(seatsAvailable) || 2,
      vehicle_info: vehicleInfo?.trim() || null,
      notes: notes?.trim() || null,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function joinDonorCarpool(carpoolId, donorId) {
  const { error } = await supabase.from("donor_carpool_members").insert({
    carpool_id: carpoolId,
    donor_id: donorId,
  });
  if (error) throw error;
}
