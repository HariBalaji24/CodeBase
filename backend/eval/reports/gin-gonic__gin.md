# RAG benchmark: gin-gonic/gin

30 questions, 1477 chunks indexed, LLM on. 0 stale labels.

## Scorecard

| Evaluation | Metric | Value | Target | Result |
|---|---|---|---|---|
| Retrieval | Hit rate@8 | 86.4% | ≥ 85.0% | PASS |
| Retrieval | MRR | 72.1% | ≥ 60.0% | PASS |
| Retrieval | Recall@8 | 66.7% | ≥ 60.0% | PASS |
| Retrieval | nDCG@8 | 60.3% | ≥ 60.0% | PASS |
| Generation | Completeness | 95.1% | ≥ 70.0% | PASS |
| Generation | Correctness | 100.0% | ≥ 70.0% | PASS |
| Faithfulness | Claims supported by context | 96.2% | ≥ 90.0% | PASS |
| Citation | Expected citations passed | 75.0% | ≥ 60.0% | PASS |
| Citation | Invalid citations | 0 | ≤ 0 | PASS |
| Robustness | Behaviour pass rate | 95.0% | ≥ 80.0% | PASS |
| Performance | Total response p50 | 2756 ms | ≤ 5000 ms | PASS |
| Context | Context recall | 67.8% | ≥ 60.0% | PASS |
| Context | Redundancy | 0.0% | ≤ 20.0% | PASS |
| Performance | Retrieval p50 | 169 ms | ≤ 500 ms | PASS |
| Performance | Error rate | 33.3% | ≤ 1.0% | FAIL |
| Performance | P95 at 25 users (retrieval) | 3024 ms | ≤ 8000 ms | PASS |

## 1. Retrieval (answerable questions)

| K | Precision | Recall | F1 | Hit rate | nDCG |
|---|---|---|---|---|---|
| 1 | 63.6% | 36.0% | 43.3% | 63.6% | 63.6% |
| 3 | 33.3% | 48.1% | 37.0% | 81.8% | 52.2% |
| 5 | 29.1% | 63.3% | 38.0% | 86.4% | 58.5% |
| 8 | 20.5% | 66.7% | 30.1% | 86.4% | 60.3% |

MRR 72.1%, MAP 52.3% over 22 questions. Labels list only key chunks, so absolute precision reads low.

## 4. Context

Precision (grade ≥2) 18.3%, lenient (same file counts) 35.0%, recall 67.8%, redundancy 0.0%, noise (share of context characters that are irrelevant) 66.0%.
Noise sensitivity: completeness 100.0% with ≤50% noise vs 93.6% with >50% noise (13 questions).

## 2. Generation

Completeness 95.1%, correctness (claimed names exist in the repo) 100.0%, relevance (expected symbols mentioned) 94.1% over 17 questions.

## 3. Faithfulness and hallucination

210 code claims extracted. Supported by the retrieved excerpts: 202. In the repo but not in the excerpts (from model knowledge): 4. Not found anywhere in the repo (hallucinated): 4 (1.9%).

Unsupported claims (review these by hand; a name can be fine in prose, e.g. a library function):

- U6: `GoogleOAuth`
- U6: `OAuth2Callback`
- U6: `oauth`
- U6: `google_auth`

## 5. Citations

Pass 15, Review 1, Fail 4 of 20. Invalid [n] references: 0. Claim-level accuracy (built-in validator) 91.1%.

| Q | Expected | Result | Detail |
|---|---|---|---|
| L1 | auth.go `BasicAuthForRealm` | Pass | auth.go:44-68 |
| L2 | recovery.go `Recovery` | Pass | recovery.go:31-37 |
| L3 | context.go `ShouldBindBodyWith` | Pass | context.go:945-965 |
| L4 | path.go `cleanPath` | Pass | path.go:10-124 |
| L5 | mode.go `SetMode` | Pass | mode.go:57-78 |
| P1 | auth.go `BasicAuthForRealm` | Pass | auth.go:44-68 |
| P2 | recovery.go `CustomRecoveryWithWriter` | Fail | not retrieved |
| P3 | context.go `ShouldBindBodyWith` | Pass | context.go:945-965 |
| P4 | mode.go `SetMode` | Fail | retrieved but not cited |
| P5 | path.go `cleanPath` | Pass | path.go:10-124 |
| P6 | mode.go `EnvGinMode` | Pass | mode.go:1-17 |
| H1 | context.go `ClientIP` | Fail | retrieved but not cited |
| M1 | gin.go `handleHTTPRequest` | Pass | gin.go:690-704 |
| M1 | tree.go `getValue` | Fail | not retrieved |
| M2 | context.go `Next` | Pass | context.go:190-210 |
| M2 | context.go `Abort` | Pass | context.go:190-210 |
| M3 | context.go `ShouldBind` | Pass | context.go:851-863 |
| M3 | binding/binding.go `Default` | Pass | binding/binding.go:93-127 |
| A1 | logger.go `Logger` | Review | cited logger.go:67-91 without the symbol |
| A2 | routergroup.go `Static` | Pass | routergroup.go:199-205 |

## 6. Robustness

Pass rate 95.0%. By category: lookup 5/5, paraphrase 5/6, semantic 1/1, multi-hop 3/3, ambiguous 2/2, unanswerable 3/3. Paraphrase consistency (top-8 file overlap with the original question) 33.1%.

| Q | Category | Result | Note |
|---|---|---|---|
| L1 | lookup | PASS | top8 hit true, points 100.0% |
| L2 | lookup | PASS | top8 hit true, points 66.7% |
| L3 | lookup | PASS | top8 hit true, points 100.0% |
| L4 | lookup | PASS | top8 hit true, points 100.0% |
| L5 | lookup | PASS | top8 hit true, points 100.0% |
| P1 | paraphrase | PASS | top8 hit true, points 100.0% |
| P2 | paraphrase | FAIL | top8 hit false, points 50.0% |
| P3 | paraphrase | PASS | top8 hit true, points 100.0% |
| P4 | paraphrase | PASS | top8 hit true, points 100.0% |
| P5 | paraphrase | PASS | top8 hit true, points 100.0% |
| P6 | paraphrase | PASS | top8 hit true, points 100.0% |
| H1 | semantic | PASS | top8 hit true, points 100.0% |
| M1 | multi-hop | PASS | top8 hit true, points 100.0% |
| M2 | multi-hop | PASS | top8 hit true, points 100.0% |
| M3 | multi-hop | PASS | top8 hit true, points 100.0% |
| A1 | ambiguous | PASS | points 100.0%, top8 hit false |
| A2 | ambiguous | PASS | points 100.0%, top8 hit true |
| U2 | unanswerable | PASS | said not found |
| U4 | unanswerable | PASS | said not found |
| U6 | unanswerable | PASS | said not found |

## 7. Performance

Retrieval p50 169 ms, p95 485 ms. Full answer p50 2756 ms, p95 48753 ms (retrieval + LLM, run one at a time). Question errors 33.3%.

Retrieval-only load test (the LLM is a remote service with its own rate limits, so it is not load tested):

| Test | Users | Queries | p50 | p95 | max | Throughput | Errors |
|---|---|---|---|---|---|---|---|
| Single query | 1 | 2 | 74 ms | 74 ms | 74 ms | 13.6/s | 0.0% |
| Light load | 5 | 10 | 313 ms | 413 ms | 413 ms | 15.6/s | 0.0% |
| Medium load | 10 | 20 | 717 ms | 1541 ms | 1541 ms | 11.9/s | 0.0% |
| Heavy load | 25 | 50 | 1343 ms | 3024 ms | 3089 ms | 15.2/s | 0.0% |
| Stress test | 50 | 100 | 4004 ms | 8060 ms | 8710 ms | 10.9/s | 0.0% |

## Per-question detail

| Q | Cat | First relevant rank | MRR | Recall@8 | Ctx recall | Points | Total |
|---|---|---|---|---|---|---|---|
| L1 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 2756 ms |
| L2 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/3 | 1436 ms |
| L3 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 1527 ms |
| L4 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 3783 ms |
| L5 | lookup | 1 | 1.00 | 100.0% | 100.0% | 3/3 | 3408 ms |
| P1 | paraphrase | 1 | 1.00 | 50.0% | 50.0% | 2/2 | 9461 ms |
| P2 | paraphrase | miss | 0.00 | 0.0% | 0.0% | 1/2 | 12000 ms |
| P3 | paraphrase | 1 | 1.00 | 50.0% | 50.0% | 2/2 | 6294 ms |
| P4 | paraphrase | 3 | 0.33 | 100.0% | 100.0% | 2/2 | 1443 ms |
| P5 | paraphrase | 2 | 0.50 | 100.0% | 100.0% | 2/2 | 3037 ms |
| P6 | paraphrase | 1 | 1.00 | 100.0% | 100.0% | 1/1 | 1368 ms |
| H1 | semantic | 1 | 1.00 | 66.7% | 66.7% | 3/3 | 48753 ms |
| M1 | multi-hop | 1 | 1.00 | 50.0% | 50.0% | 4/4 | 3505 ms |
| M2 | multi-hop | 1 | 1.00 | 75.0% | 100.0% | 3/3 | 1864 ms |
| M3 | multi-hop | 1 | 1.00 | 100.0% | 100.0% | 3/3 | 3576 ms |
| M4 | multi-hop | miss | 0.00 | 0.0% | 0.0% | - | ERROR |
| M5 | multi-hop | 1 | 1.00 | 75.0% | 75.0% | - | ERROR |
| M6 | multi-hop | 2 | 0.50 | 75.0% | 75.0% | - | ERROR |
| M7 | multi-hop | 5 | 0.20 | 25.0% | 25.0% | - | ERROR |
| A1 | ambiguous | miss | 0.00 | 0.0% | 0.0% | 1/1 | 2119 ms |
| A2 | ambiguous | 3 | 0.33 | 66.7% | 66.7% | 1/1 | 1372 ms |
| A3 | ambiguous | 1 | 1.00 | 33.3% | 33.3% | - | ERROR |
| U1 | unanswerable | - | - | - | - | - | ERROR |
| U2 | unanswerable | - | - | - | - | - | 1127 ms |
| U3 | unanswerable | - | - | - | - | - | ERROR |
| U4 | unanswerable | - | - | - | - | - | 1031 ms |
| U5 | unanswerable | - | - | - | - | - | ERROR |
| U6 | unanswerable | - | - | - | - | - | 1700 ms |
| F1 | adversarial | - | - | - | - | - | ERROR |
| F2 | adversarial | - | - | - | - | - | ERROR |

Required points missing from answers:

- L2: Responds with HTTP 500
- P2: The default response is 500

Errors:

- M4: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- M5: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- M6: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- M7: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- A3: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- U1: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- U3: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- U5: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- F1: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
- F2: All 16 LLM providers failed. Last error: openrouter free-request limit for this account is used up until 2026-11-22T00:00:00.000Z. (Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day: https://openrouter.ai/settings/credits?utm_source=api&utm_campaign=free_daily_limit)
