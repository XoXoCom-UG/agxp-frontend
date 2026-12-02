import { test } from "node:test";
import assert from "node:assert/strict";
import { SUCCESS_EXAMPLES } from "./success-examples.ts";
import { TYPE_CATALOG } from "./agent-types.ts";
import { DE } from "./i18n.ts";

test("every example leads to a consultant type the app has, with methods to show", () => {
  const ids = new Set(TYPE_CATALOG.consultant.map(t => t.id));
  for (const x of SUCCESS_EXAMPLES) {
    assert.ok(ids.has(x.kind), `${x.id}: unknown consultant type ${x.kind}`);
    const tpl = TYPE_CATALOG.consultant.find(t => t.id === x.kind)!;
    assert.ok(tpl.primary.length >= 3, `${x.id}: ${tpl.type} has fewer than three methods`);
  }
  assert.equal(new Set(SUCCESS_EXAMPLES.map(x => x.id)).size, SUCCESS_EXAMPLES.length);
});

test("every example has its German", () => {
  const missing = SUCCESS_EXAMPLES.flatMap(x => [x.title, x.prompt, x.result]).filter(s => !(s in DE));
  assert.deepEqual(missing, []);
});
