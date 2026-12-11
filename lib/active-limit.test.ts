import { test } from "node:test";
import assert from "node:assert/strict";
import { consultantToArchiveWith } from "./active-limit.ts";

const project = (id: string, consultant: string | null, status = "In Progress") =>
  ({ id, consultant_agent_id: consultant, status: status as "In Progress" | "Archived" });

test("archiving a project takes its consultant along, unless it still has another open project", () => {
  const ps = [project("p1", "a"), project("p2", "b"), project("p3", "b"), project("p4", "c"), project("p5", "c", "Archived")];
  assert.equal(consultantToArchiveWith(ps[0], ps), "a");
  assert.equal(consultantToArchiveWith(ps[1], ps), null);
  assert.equal(consultantToArchiveWith(ps[3], ps), "c");
  assert.equal(consultantToArchiveWith(project("p6", null), ps), null);
});
