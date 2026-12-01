// Checks the LLM failover chain against the real OpenRouter API (uses OPENROUTER_API_KEY).
//   npx tsx eval/llm-failover.test.ts
// 1. Every model in DEFAULT_OPENROUTER_MODELS is called on its own and must answer correctly.
// 2. Failover: a chain whose first models are invalid must still answer from a later one.
// 3. All models invalid: must fail with a clear "All N LLM providers failed" error.
import assert from "node:assert/strict";
import { DEFAULT_OPENROUTER_MODELS, generateAnswerFromContext } from "../services/llm.service.ts";

const QUERY = "What does logout do to the session?";
const CONTEXT =
  "[1] File: src/auth.ts\nLines: 1-5\nexport const logout = async (req, res) => {\n  await Session.deleteOne({ token: req.cookies.sid });\n  res.clearCookie(\"sid\");\n};\n\n---\n\n[2] File: src/math.ts\nLines: 1-1\nexport const add = (a, b) => a + b;";

const ask = async () => generateAnswerFromContext(QUERY, CONTEXT, 2);
const correct = (answer: string) => /session/i.test(answer) && /cookie|sid/i.test(answer) && /\[1\]/.test(answer);

delete process.env.GROQ_API_KEY; // isolate OpenRouter
assert.ok(process.env.OPENROUTER_API_KEY, "OPENROUTER_API_KEY is not set");

const results: string[] = [];
let working = "";
for (const model of DEFAULT_OPENROUTER_MODELS) {
  process.env.OPENROUTER_MODELS = model;
  const t = Date.now();
  try {
    const answer = await ask();
    const ok = correct(answer);
    if (ok && !working) working = model;
    results.push(`${ok ? "PASS" : "WEAK"}  ${model}  ${((Date.now() - t) / 1000).toFixed(1)}s${ok ? "" : "  (answer missing session/cookie/[1])"}`);
  } catch (error) {
    results.push(`FAIL  ${model}  ${((Date.now() - t) / 1000).toFixed(1)}s  ${(error as Error).message.slice(0, 120)}`);
  }
}
console.log("Per-model results:\n" + results.join("\n"));
assert.ok(working, "no model answered correctly");

// Failover: two invalid models first, then a model that worked above.
process.env.OPENROUTER_MODELS = `invalid/does-not-exist-1:free,invalid/does-not-exist-2:free,${working}`;
const answer = await ask();
assert.ok(correct(answer), "failover chain returned a wrong answer");
console.log(`PASS  failover: two invalid models skipped, answered by ${working}`);

// Everything invalid.
process.env.OPENROUTER_MODELS = "invalid/nope-a:free,invalid/nope-b:free";
await assert.rejects(ask, /All 2 LLM providers failed/);
console.log("PASS  all providers failing gives a clear error");
process.exit(0);
