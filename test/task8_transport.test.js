import assert from "node:assert/strict";
import {
  ESTIMATE_DISCLAIMER,
  buildCabAppLinks,
  calculateEstimatedFare,
  canTransitionTransportStatus,
  validateFareSubmission,
  validateScreenshotFile,
} from "../src/services/transportService.js";

console.log("=== RUNNING TASK 8 TRANSPORT COORDINATION TESTS ===");

// Test 1: Fare Estimation Formula
console.log("Test 8.1: Verify fare estimation formula and breakdown");
const sampleRateCard = {
  provider: "uber",
  vehicle_category: "ubergo",
  base_fare: 50,
  rate_per_km: 15.5,
  rate_per_min: 2,
  additional_charges: 20,
  range_variance_pct: 0.15,
  currency: "INR",
  is_sample: true,
};
const est = calculateEstimatedFare({
  distanceKm: 10,
  durationMin: 25,
  rateCard: sampleRateCard,
});
// 50 + (10 * 15.5) + (25 * 2) + 20 = 50 + 155 + 50 + 20 = 275
assert.equal(est.distanceCharge, 155);
assert.equal(est.timeCharge, 50);
assert.equal(est.estimatedFare, 275);
assert.equal(est.minFare, 233.75);
assert.equal(est.maxFare, 316.25);
assert.equal(est.isSample, true);
assert.ok(ESTIMATE_DISCLAIMER.includes("Not an official Ola/Uber quote"));
assert.throws(
  () =>
    calculateEstimatedFare({
      distanceKm: 0,
      durationMin: 15,
      rateCard: sampleRateCard,
    }),
  /Distance must be a positive number/
);
console.log("-> PASS: Fare estimation formula verified.");

// Test 2: Cab App Deep Links & Fallbacks
console.log("Test 8.2: Verify Ola and Uber deep links and fallbacks");
const uberLinks = buildCabAppLinks("uber", "Indiranagar", "Manipal Hospital");
assert.ok(uberLinks.primaryUrl.startsWith("https://m.uber.com/ul/?"));
assert.ok(uberLinks.primaryUrl.includes("Manipal+Hospital"));
assert.equal(uberLinks.fallbackUrl, "https://m.uber.com/");

const olaLinks = buildCabAppLinks("ola", "Indiranagar", "Manipal Hospital");
assert.ok(olaLinks.primaryUrl.startsWith("https://book.olacabs.com/?"));
assert.equal(olaLinks.fallbackUrl, "https://www.olacabs.com/");
console.log("-> PASS: Cab app links and fallbacks verified.");

// Test 3: Screenshot Validation
console.log("Test 8.3: Verify screenshot file validation (JPG, JPEG, PNG, WEBP)");
assert.equal(
  validateScreenshotFile({ name: "fare.jpg", type: "image/jpeg", size: 500000 }).valid,
  true
);
assert.equal(
  validateScreenshotFile({ name: "fare.jpeg", type: "image/jpeg", size: 500000 }).valid,
  true
);
assert.equal(
  validateScreenshotFile({ name: "fare.png", type: "image/png", size: 500000 }).valid,
  true
);
assert.equal(
  validateScreenshotFile({ name: "fare.webp", type: "image/webp", size: 500000 }).valid,
  true
);
assert.equal(
  validateScreenshotFile({ name: "fare.pdf", type: "application/pdf", size: 500000 }).valid,
  false
);
assert.equal(
  validateScreenshotFile({ name: "huge.png", type: "image/png", size: 6 * 1024 * 1024 }).valid,
  false
);
console.log("-> PASS: Screenshot validation verified.");

// Test 4: Fare Submission Validation
console.log("Test 8.4: Verify fare submission input validation");
assert.notEqual(
  validateFareSubmission({
    pickupLocation: "",
    provider: "uber",
    distanceKm: 5,
    durationMin: 15,
    submittedFare: 150,
  }),
  null
);
assert.notEqual(
  validateFareSubmission({
    pickupLocation: "Koramangala",
    provider: "uber",
    distanceKm: 5,
    durationMin: 15,
    submittedFare: 0,
  }),
  null
);
assert.equal(
  validateFareSubmission({
    pickupLocation: "Koramangala",
    provider: "ola",
    distanceKm: 5,
    durationMin: 15,
    submittedFare: 165,
  }),
  null
);
console.log("-> PASS: Fare submission validation verified.");

// Test 5: Status Transitions & Approval Guardrails
console.log("Test 8.5: Verify donor cannot self-approve or book before approval");
assert.equal(
  canTransitionTransportStatus("Awaiting Fare Approval", "Fare Approved", {
    transportOption: "cab",
    approvalStatus: "pending",
    actorRole: "donor",
  }),
  false
);
assert.equal(
  canTransitionTransportStatus("Awaiting Fare Approval", "Ride Booked", {
    transportOption: "cab",
    approvalStatus: "pending",
    actorRole: "donor",
  }),
  false
);
assert.equal(
  canTransitionTransportStatus("Fare Approved", "Ride Booked", {
    transportOption: "cab",
    approvalStatus: "approved",
    actorRole: "donor",
  }),
  true
);
assert.equal(
  canTransitionTransportStatus("Ride Booked", "Donor En Route", {
    transportOption: "cab",
    approvalStatus: "approved",
    actorRole: "donor",
  }),
  true
);
assert.equal(
  canTransitionTransportStatus("Donor En Route", "Donor Arrived", {
    transportOption: "cab",
    approvalStatus: "approved",
    actorRole: "donor",
  }),
  true
);
console.log("-> PASS: Status transitions and approval guardrails verified.");
console.log("=== ALL TASK 8 TRANSPORT TESTS PASSED ===");
