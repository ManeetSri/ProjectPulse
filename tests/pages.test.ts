import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchAll, PAGE } from "../src/lib/pages";

/** A list of `total` rows, noting which pages were asked for and how many were in flight together. */
function list(total: number) {
  const asked: number[] = [];
  let open = 0, most = 0;
  const query = () => ({
    order: () => ({
      range: async (from: number, to: number) => {
        asked.push(from);
        most = Math.max(most, ++open);
        await new Promise((r) => setTimeout(r, 1));
        open--;
        return { data: Array.from({ length: Math.max(0, Math.min(total, to + 1) - from) }, (_, i) => ({ n: from + i })), error: null };
      },
    }),
  });
  return { query, asked, together: () => most };
}

test("a short list takes one request", async () => {
  const source = list(7);
  assert.equal((await fetchAll(source.query)).length, 7);
  assert.deepEqual(source.asked, [0]);
});

for (const total of [PAGE, PAGE + 1, PAGE * 2, PAGE * 4, PAGE * 9 + 3]) {
  test(`all ${total} rows come back once each, in order`, async () => {
    const source = list(total);
    const rows = await fetchAll<{ n: number }>(source.query);
    assert.deepEqual(rows.map((r) => r.n), Array.from({ length: total }, (_, i) => i));
  });
}

test("the pages after the first are asked for together", async () => {
  const source = list(PAGE * 4);
  await fetchAll(source.query);
  assert.equal(source.together(), 3);
});

test("a failed page is an error, not a shorter list", async () => {
  const failing = () => ({ order: () => ({ range: async () => ({ data: null, error: { message: "denied" } }) }) });
  await assert.rejects(fetchAll(failing), /denied/);
});
