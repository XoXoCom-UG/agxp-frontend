import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAmount, priceFromStripe } from "./price-format.ts";

test("a whole price has no cents, a price with cents keeps them", () => {
  assert.equal(formatAmount({ amount: 1900, currency: "eur" }, "en"), "€19");
  assert.equal(formatAmount({ amount: 1990, currency: "eur" }, "en"), "€19.90");
  // German puts the sign after the number, with a (non-breaking) space.
  assert.match(formatAmount({ amount: 1900, currency: "eur" }, "de"), /^19\s€$/);
  assert.match(formatAmount({ amount: 1990, currency: "eur" }, "de"), /^19,90\s€$/);
});

test("only a recurring price with an amount reaches a plan card", () => {
  assert.deepEqual(
    priceFromStripe({ id: "price_1", unit_amount: 4900, currency: "eur", recurring: { interval: "month", interval_count: 1 } }),
    { amount: 4900, currency: "eur", interval: "month" },
  );
  assert.equal(priceFromStripe({ unit_amount: 4900, currency: "eur", recurring: null }), null);
  assert.equal(priceFromStripe({ unit_amount: null, currency: "eur", recurring: { interval: "month" } }), null);
  assert.equal(priceFromStripe({ error: { message: "No such price" } }), null);
  assert.equal(priceFromStripe(null), null);
});
