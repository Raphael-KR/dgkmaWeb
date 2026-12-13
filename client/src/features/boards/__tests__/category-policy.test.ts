import assert from "node:assert/strict";
import test from "node:test";
import { isRegularPostCategory, isSelectablePostCategory } from "@shared/category-policy";

test("active database categories are selectable and regular forms exclude notices", () => {
  const names = ["notice", "free", "event", "news", "obituary", "celebration"];

  for (const name of names) {
    assert.equal(isSelectablePostCategory({ name, isActive: true }), true);
    assert.equal(
      isRegularPostCategory({ name, isActive: true }),
      name !== "obituary" && name !== "celebration",
    );
  }

  assert.equal(isSelectablePostCategory({ name: "all", isActive: true }), false);
  assert.equal(isSelectablePostCategory({ name: "notice", isActive: false }), false);
  assert.equal(isSelectablePostCategory({ name: "market", isActive: true }), true);
  assert.equal(isSelectablePostCategory(undefined), false);
});
