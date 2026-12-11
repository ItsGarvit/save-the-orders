// Run: node operations.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { pickupBoard, applyEdits, planRecovery, noAction, callList } from "./operations.mjs";

const s = JSON.parse(fs.readFileSync(new URL("./data/pickups.json", import.meta.url)));
const ids = list => list.map(o => o.id);

assert.deepEqual(ids(pickupBoard(s, false).filter(o => o.atRisk)), [], "no risk before disruption");
assert.equal(pickupBoard(s, true).find(o => o.atRisk).id, "PU-216", "first shortage is PU-216");
assert.deepEqual(ids(noAction(s, true).lost), ["PU-216", "PU-218", "PU-219"]);

const full = planRecovery(s, true, "pickups");
assert.deepEqual(ids(full.lost), [], "default budget saves everything");
assert.ok(full.cost <= s.budget);

const tight = applyEdits(s, { budget: 400 });
assert.equal(planRecovery(tight, true, "pickups").saved.length, 2, "400 budget saves two");
assert.ok(planRecovery(tight, true, "pickups").cost <= 400);
const flagged = planRecovery(tight, true, "pickups", { protectedIds: ["PU-219"] });
assert.ok(ids(flagged.saved).includes("PU-219"), "flagged order wins the trade-off");

const late = applyEdits(s, { quoteEta: { "Q-17": "2027-03-26T13:00", "Q-22": "2027-03-26T13:00" } });
const lateless = planRecovery(late, true, "pickups");
assert.ok(ids(lateless.lost).includes("PU-216"), "arrivals after the deadline cannot save PU-216");
assert.ok(callList(late, true, lateless).some(c => c.id === "PU-216" && c.restock), "call list offers a restock time");

const broke = applyEdits(s, { budget: 0 });
assert.equal(planRecovery(broke, true, "pickups").saved.length, 0);
console.log("all tests passed");
