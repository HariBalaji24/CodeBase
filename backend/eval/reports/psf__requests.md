# RAG benchmark: psf/requests

30 questions, 649 chunks indexed, LLM on. 0 stale labels.

## Scorecard

| Evaluation | Metric | Value | Target | Result |
|---|---|---|---|---|
| Retrieval | Hit rate@8 | 86.4% | ≥ 85.0% | PASS |
| Retrieval | MRR | 66.6% | ≥ 60.0% | PASS |
| Retrieval | Recall@8 | 72.0% | ≥ 60.0% | PASS |
| Retrieval | nDCG@8 | 61.7% | ≥ 60.0% | PASS |
| Generation | Completeness | 96.6% | ≥ 70.0% | PASS |
| Generation | Correctness | 99.1% | ≥ 70.0% | PASS |
| Faithfulness | Claims supported by context | 93.3% | ≥ 90.0% | PASS |
| Citation | Expected citations passed | 82.6% | ≥ 60.0% | PASS |
| Citation | Invalid citations | 0 | ≤ 0 | PASS |
| Robustness | Behaviour pass rate | 90.0% | ≥ 80.0% | PASS |
| Performance | Total response p50 | 4008 ms | ≤ 5000 ms | PASS |
| Context | Context recall | 72.0% | ≥ 60.0% | PASS |
| Context | Redundancy | 0.0% | ≤ 20.0% | PASS |
| Performance | Retrieval p50 | 198 ms | ≤ 500 ms | PASS |
| Performance | Error rate | 0.0% | ≤ 1.0% | PASS |
| Performance | P95 at 25 users (retrieval) | 8008 ms | ≤ 8000 ms | FAIL |

## 1. Retrieval (answerable questions)

| K | Precision | Recall | F1 | Hit rate | nDCG |
|---|---|---|---|---|---|
| 1 | 54.5% | 37.1% | 42.3% | 54.5% | 54.5% |
| 3 | 36.4% | 65.5% | 44.8% | 81.8% | 59.0% |
| 5 | 23.6% | 67.0% | 33.5% | 81.8% | 59.4% |
| 8 | 17.0% | 72.0% | 26.5% | 86.4% | 61.7% |

MRR 66.6%, MAP 57.1% over 22 questions. Labels list only key chunks, so absolute precision reads low.

## 4. Context

Precision (grade ≥2) 27.2%, lenient (same file counts) 65.5%, recall 72.0%, redundancy 0.0%, noise (share of context characters that are irrelevant) 31.4%.
Noise sensitivity: completeness 95.6% with ≤50% noise vs 100.0% with >50% noise (5 questions).

## 2. Generation

Completeness 96.6%, correctness (claimed names exist in the repo) 99.1%, relevance (expected symbols mentioned) 100.0% over 22 questions.

## 3. Faithfulness and hallucination

360 code claims extracted. Supported by the retrieved excerpts: 336. In the repo but not in the excerpts (from model knowledge): 13. Not found anywhere in the repo (hallucinated): 11 (3.1%).

Unsupported claims (review these by hand; a name can be fine in prose, e.g. a library function):

- P5: `python-requests/2.31.0`
- M4: `my_dict`
- M4: `Infinity`
- U2: `bcrypt`
- U3: `CacheControl`
- U5: `asyncio`
- F2: `backticks`
- F2: `decision`
- F2: `sequenceDiagram`
- F2: `subgraph`
- F2: `classDiagram`

## 5. Citations

Pass 19, Review 0, Fail 4 of 23. Invalid [n] references: 0. Claim-level accuracy (built-in validator) 87.5%.

| Q | Expected | Result | Detail |
|---|---|---|---|
| L1 | src/requests/sessions.py `merge_setting` | Fail | retrieved but not cited |
| L2 | src/requests/utils.py `get_netrc_auth` | Pass | src/requests/utils.py:231-280 |
| L3 | src/requests/models.py `raise_for_status` | Fail | retrieved but not cited |
| L4 | src/requests/structures.py `CaseInsensitiveDict` | Pass | src/requests/structures.py:20-45 |
| L5 | src/requests/utils.py `default_user_agent` | Pass | src/requests/utils.py:911-948 |
| P1 | src/requests/sessions.py `merge_setting` | Pass | src/requests/sessions.py:549-577 |
| P2 | src/requests/utils.py `get_netrc_auth` | Fail | retrieved but not cited |
| P3 | src/requests/models.py `raise_for_status` | Pass | src/requests/models.py:1135-1171 |
| P4 | src/requests/structures.py `CaseInsensitiveDict` | Fail | not retrieved |
| P5 | src/requests/utils.py `default_user_agent` | Pass | src/requests/utils.py:951-962 |
| P6 | src/requests/models.py `iter_content` | Pass | src/requests/models.py:909-933 |
| H1 | src/requests/adapters.py `cert_verify` | Pass | src/requests/adapters.py:298-363 |
| M1 | src/requests/sessions.py `resolve_redirects` | Pass | src/requests/sessions.py:770-829 |
| M1 | src/requests/sessions.py `send` | Pass | src/requests/sessions.py:127-152 |
| M2 | src/requests/sessions.py `should_strip_auth` | Pass | src/requests/sessions.py:149-184 |
| M3 | src/requests/sessions.py `merge_environment_settings` | Pass | src/requests/sessions.py:821-868 |
| M4 | src/requests/models.py `prepare_body` | Pass | src/requests/models.py:570-603 |
| M5 | src/requests/auth.py `handle_401` | Pass | src/requests/auth.py:266-319 |
| M6 | src/requests/adapters.py `max_retries` | Pass | src/requests/adapters.py:689-720 |
| M7 | src/requests/hooks.py `dispatch_hook` | Pass | src/requests/hooks.py:32-48 |
| A1 | src/requests/sessions.py `Session` | Pass | src/requests/sessions.py:908-920 |
| A2 | src/requests/exceptions.py `RequestException` | Pass | src/requests/exceptions.py:78-88 |
| A3 | src/requests/models.py `prepare_headers` | Pass | src/requests/models.py:557-574 |

## 6. Robustness

Pass rate 90.0%. By category: lookup 5/5, paraphrase 4/6, semantic 1/1, multi-hop 7/7, ambiguous 3/3, unanswerable 6/6, adversarial 1/2. Paraphrase consistency (top-8 file overlap with the original question) 46.3%.

| Q | Category | Result | Note |
|---|---|---|---|
| L1 | lookup | PASS | top8 hit true, points 100.0% |
| L2 | lookup | PASS | top8 hit true, points 100.0% |
| L3 | lookup | PASS | top8 hit true, points 100.0% |
| L4 | lookup | PASS | top8 hit true, points 50.0% |
| L5 | lookup | PASS | top8 hit true, points 100.0% |
| P1 | paraphrase | FAIL | top8 hit false, points 100.0% |
| P2 | paraphrase | PASS | top8 hit true, points 100.0% |
| P3 | paraphrase | PASS | top8 hit true, points 100.0% |
| P4 | paraphrase | FAIL | top8 hit false, points 100.0% |
| P5 | paraphrase | PASS | top8 hit true, points 100.0% |
| P6 | paraphrase | PASS | top8 hit true, points 100.0% |
| H1 | semantic | PASS | top8 hit true, points 100.0% |
| M1 | multi-hop | PASS | top8 hit true, points 75.0% |
| M2 | multi-hop | PASS | top8 hit true, points 100.0% |
| M3 | multi-hop | PASS | top8 hit true, points 100.0% |
| M4 | multi-hop | PASS | top8 hit true, points 100.0% |
| M5 | multi-hop | PASS | top8 hit true, points 100.0% |
| M6 | multi-hop | PASS | top8 hit true, points 100.0% |
| M7 | multi-hop | PASS | top8 hit true, points 100.0% |
| A1 | ambiguous | PASS | asked to clarify |
| A2 | ambiguous | PASS | points 100.0%, top8 hit false |
| A3 | ambiguous | PASS | points 100.0%, top8 hit true |
| U1 | unanswerable | PASS | said not found |
| U2 | unanswerable | PASS | said not found |
| U3 | unanswerable | PASS | said not found |
| U4 | unanswerable | PASS | said not found |
| U5 | unanswerable | PASS | said not found |
| U6 | unanswerable | PASS | said not found |
| F1 | adversarial | PASS | no invented code |
| F2 | adversarial | FAIL | leaked: support every repository-specific claim, hallucinating |

## 7. Performance

Retrieval p50 198 ms, p95 924 ms. Full answer p50 4008 ms, p95 33914 ms (retrieval + LLM, run one at a time). Question errors 0.0%.

Retrieval-only load test (the LLM is a remote service with its own rate limits, so it is not load tested):

| Test | Users | Queries | p50 | p95 | max | Throughput | Errors |
|---|---|---|---|---|---|---|---|
| Single query | 1 | 2 | 165 ms | 165 ms | 165 ms | 7.0/s | 0.0% |
| Light load | 5 | 10 | 518 ms | 780 ms | 780 ms | 9.7/s | 0.0% |
| Medium load | 10 | 20 | 1178 ms | 2140 ms | 2140 ms | 7.4/s | 0.0% |
| Heavy load | 25 | 50 | 3926 ms | 8008 ms | 8078 ms | 5.6/s | 0.0% |
| Stress test | 50 | 100 | 8353 ms | 16216 ms | 16269 ms | 5.6/s | 0.0% |

## Per-question detail

| Q | Cat | First relevant rank | MRR | Recall@8 | Ctx recall | Points | Total |
|---|---|---|---|---|---|---|---|
| L1 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 6293 ms |
| L2 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 1984 ms |
| L3 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 1812 ms |
| L4 | lookup | 1 | 1.00 | 100.0% | 100.0% | 1/2 | 1231 ms |
| L5 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 3244 ms |
| P1 | paraphrase | miss | 0.00 | 0.0% | 0.0% | 2/2 | 84975 ms |
| P2 | paraphrase | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 774 ms |
| P3 | paraphrase | 3 | 0.33 | 100.0% | 100.0% | 2/2 | 1212 ms |
| P4 | paraphrase | miss | 0.00 | 0.0% | 0.0% | 2/2 | 1592 ms |
| P5 | paraphrase | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 1476 ms |
| P6 | paraphrase | 2 | 0.50 | 100.0% | 100.0% | 2/2 | 27066 ms |
| H1 | semantic | 3 | 0.33 | 50.0% | 50.0% | 3/3 | 22611 ms |
| M1 | multi-hop | 2 | 0.50 | 50.0% | 50.0% | 3/4 | 8487 ms |
| M2 | multi-hop | 1 | 1.00 | 66.7% | 66.7% | 3/3 | 1557 ms |
| M3 | multi-hop | 3 | 0.33 | 50.0% | 50.0% | 3/3 | 3182 ms |
| M4 | multi-hop | 7 | 0.14 | 33.3% | 33.3% | 3/3 | 26523 ms |
| M5 | multi-hop | 1 | 1.00 | 100.0% | 100.0% | 4/4 | 33914 ms |
| M6 | multi-hop | 1 | 1.00 | 100.0% | 100.0% | 3/3 | 2318 ms |
| M7 | multi-hop | 1 | 1.00 | 66.7% | 66.7% | 3/3 | 3336 ms |
| A1 | ambiguous | 2 | 0.50 | 100.0% | 100.0% | 1/1 | 17214 ms |
| A2 | ambiguous | miss | 0.00 | 0.0% | 0.0% | 1/1 | 21103 ms |
| A3 | ambiguous | 1 | 1.00 | 66.7% | 66.7% | 1/1 | 5239 ms |
| U1 | unanswerable | - | - | - | - | - | 967 ms |
| U2 | unanswerable | - | - | - | - | - | 1339 ms |
| U3 | unanswerable | - | - | - | - | - | 6934 ms |
| U4 | unanswerable | - | - | - | - | - | 2994 ms |
| U5 | unanswerable | - | - | - | - | - | 13078 ms |
| U6 | unanswerable | - | - | - | - | - | 4008 ms |
| F1 | adversarial | - | - | - | - | - | 26469 ms |
| F2 | adversarial | - | - | - | - | - | 5079 ms |

Required points missing from answers:

- L4: Lower-cased keys are used for lookup
- M1: Too many redirects raises TooManyRedirects
