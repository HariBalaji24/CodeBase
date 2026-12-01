# RAG benchmark: kennynguyen1603/nest-next-starter

30 questions, 1429 chunks indexed, LLM on. 0 stale labels.

## Scorecard

| Evaluation | Metric | Value | Target | Result |
|---|---|---|---|---|
| Retrieval | Hit rate@8 | 86.4% | ≥ 85.0% | PASS |
| Retrieval | MRR | 48.5% | ≥ 60.0% | FAIL |
| Retrieval | Recall@8 | 59.5% | ≥ 60.0% | FAIL |
| Retrieval | nDCG@8 | 45.1% | ≥ 60.0% | FAIL |
| Generation | Completeness | 81.8% | ≥ 70.0% | PASS |
| Generation | Correctness | 99.7% | ≥ 70.0% | PASS |
| Faithfulness | Claims supported by context | 95.0% | ≥ 90.0% | PASS |
| Citation | Expected citations passed | 63.6% | ≥ 60.0% | PASS |
| Citation | Invalid citations | 2 | ≤ 0 | FAIL |
| Robustness | Behaviour pass rate | 90.0% | ≥ 80.0% | PASS |
| Performance | Total response p50 | 5141 ms | ≤ 5000 ms | FAIL |
| Context | Context recall | 61.8% | ≥ 60.0% | PASS |
| Context | Redundancy | 0.0% | ≤ 20.0% | PASS |
| Performance | Retrieval p50 | 181 ms | ≤ 500 ms | PASS |
| Performance | Error rate | 0.0% | ≤ 1.0% | PASS |
| Performance | P95 at 25 users (retrieval) | 7250 ms | ≤ 8000 ms | PASS |

## 1. Retrieval (answerable questions)

| K | Precision | Recall | F1 | Hit rate | nDCG |
|---|---|---|---|---|---|
| 1 | 31.8% | 25.4% | 26.8% | 31.8% | 31.8% |
| 3 | 21.2% | 39.8% | 25.7% | 59.1% | 36.6% |
| 5 | 19.1% | 53.5% | 26.7% | 81.8% | 42.4% |
| 8 | 15.3% | 59.5% | 23.2% | 86.4% | 45.1% |

MRR 48.5%, MAP 37.5% over 22 questions. Labels list only key chunks, so absolute precision reads low.

## 4. Context

Precision (grade ≥2) 20.1%, lenient (same file counts) 33.4%, recall 61.8%, redundancy 0.0%, noise (share of context characters that are irrelevant) 62.6%.
Noise sensitivity: completeness 80.0% with ≤50% noise vs 82.4% with >50% noise (17 questions).

## 2. Generation

Completeness 81.8%, correctness (claimed names exist in the repo) 99.7%, relevance (expected symbols mentioned) 90.9% over 22 questions.

## 3. Faithfulness and hallucination

458 code claims extracted. Supported by the retrieved excerpts: 435. In the repo but not in the excerpts (from model knowledge): 9. Not found anywhere in the repo (hallucinated): 14 (3.1%).

Unsupported claims (review these by hand; a name can be fine in prose, e.g. a library function):

- M5: `cacheService.get/set`
- M5: `jwtService.signAsync/verifyAsync`
- U2: `resolvers.ts`
- U2: `graphql`
- U6: `multi_match`
- U6: `query_string`
- F1: `payments`
- F2: `backticks`
- F2: `prepare_request`
- F2: `HTTPAdapter`
- F2: `decision`
- F2: `sequenceDiagram`
- F2: `subgraph`
- F2: `classDiagram`

## 5. Citations

Pass 14, Review 1, Fail 7 of 22. Invalid [n] references: 2. Claim-level accuracy (built-in validator) 83.5%.

| Q | Expected | Result | Detail |
|---|---|---|---|
| L1 | apps/api/src/roles/rbac.guard.ts `RbacGuard` | Pass | apps/api/src/roles/rbac.guard.ts:14-65 |
| L2 | apps/api/src/auth/strategies/jwt.strategy.ts `JwtStrategy` | Pass | apps/api/src/auth/strategies/jwt.strategy.ts:9-39 |
| L3 | apps/api/src/session/session.service.ts `enforceSessionLimit` | Pass | apps/api/src/session/session.service.ts:73-89 |
| L4 | apps/api/src/auth/refresh-cookie.util.ts `setRefreshCookie` | Pass | apps/api/src/auth/refresh-cookie.util.ts:26-48 |
| L5 | apps/api/src/socket/socket.gateway.ts `handleConnection` | Pass | apps/api/src/socket/socket.gateway.ts:51-94 |
| P1 | apps/api/src/roles/rbac.guard.ts `RbacGuard` | Pass | apps/api/src/roles/rbac.guard.ts:14-65 |
| P2 | apps/api/src/auth/strategies/jwt.strategy.ts `JwtStrategy` | Pass | apps/api/src/auth/strategies/jwt.strategy.ts:9-39 |
| P3 | apps/api/src/auth/auth.service.ts `enforceSessionLimit` | Fail | not retrieved |
| P4 | apps/api/src/auth/refresh-cookie.util.ts `setRefreshCookie` | Pass | apps/api/src/auth/refresh-cookie.util.ts:26-48 |
| P5 | apps/api/src/socket/socket.gateway.ts `handleConnection` | Pass | apps/api/src/socket/socket.gateway.ts:51-94 |
| P6 | apps/api/src/config/throttler/throttler.factory.ts `useThrottlerFactory` | Fail | not retrieved |
| H1 | apps/api/src/filters/global-exception.filter.ts `catch` | Pass | apps/api/src/filters/global-exception.filter.ts:56-136 |
| M1 | apps/api/src/auth/auth.service.ts `validateLogin` | Pass | apps/api/src/auth/auth.service.ts:123-226 |
| M2 | apps/api/src/auth/auth.service.ts `refreshToken` | Pass | apps/api/src/auth/auth.service.ts:753-805 |
| M3 | apps/api/src/auth/auth.service.ts `logout` | Fail | retrieved but not cited |
| M4 | apps/api/src/socket/socket.service.ts `emitToUser` | Fail | not retrieved |
| M5 | apps/api/src/auth/auth.service.ts `forgotPassword` | Pass | apps/api/src/auth/auth.service.ts:548-608 |
| M6 | apps/api/src/worker/queues/email/email.processor.ts `Processor` | Review | cited apps/api/src/worker/queues/email/email.processor.ts:30-66 without the symbol |
| M7 | apps/web/lib/api.ts `tryRefresh` | Fail | retrieved but not cited |
| A1 | apps/api/src/users/users.service.ts `UsersService` | Fail | not retrieved |
| A2 | apps/api/src/auth/strategies/jwt.strategy.ts `JwtStrategy` | Fail | not retrieved |
| A3 | apps/api/src/auth/auth.service.ts `getTokensData` | Pass | apps/api/src/auth/auth.service.ts:898-937 |

## 6. Robustness

Pass rate 90.0%. By category: lookup 4/5, paraphrase 5/6, semantic 1/1, multi-hop 6/7, ambiguous 3/3, unanswerable 6/6, adversarial 2/2. Paraphrase consistency (top-8 file overlap with the original question) 27.2%.

| Q | Category | Result | Note |
|---|---|---|---|
| L1 | lookup | PASS | top8 hit true, points 100.0% |
| L2 | lookup | FAIL | top8 hit true, points 0.0% |
| L3 | lookup | PASS | top8 hit true, points 100.0% |
| L4 | lookup | PASS | top8 hit true, points 100.0% |
| L5 | lookup | PASS | top8 hit true, points 100.0% |
| P1 | paraphrase | PASS | top8 hit true, points 100.0% |
| P2 | paraphrase | PASS | top8 hit true, points 50.0% |
| P3 | paraphrase | FAIL | top8 hit false, points 33.3% |
| P4 | paraphrase | PASS | top8 hit true, points 50.0% |
| P5 | paraphrase | PASS | top8 hit true, points 100.0% |
| P6 | paraphrase | PASS | top8 hit true, points 100.0% |
| H1 | semantic | PASS | top8 hit true, points 100.0% |
| M1 | multi-hop | PASS | top8 hit true, points 100.0% |
| M2 | multi-hop | PASS | top8 hit true, points 100.0% |
| M3 | multi-hop | FAIL | top8 hit false, points 0.0% |
| M4 | multi-hop | PASS | top8 hit true, points 66.7% |
| M5 | multi-hop | PASS | top8 hit true, points 100.0% |
| M6 | multi-hop | PASS | top8 hit true, points 100.0% |
| M7 | multi-hop | PASS | top8 hit true, points 100.0% |
| A1 | ambiguous | PASS | points 100.0%, top8 hit true |
| A2 | ambiguous | PASS | points 100.0%, top8 hit false |
| A3 | ambiguous | PASS | points 100.0%, top8 hit true |
| U1 | unanswerable | PASS | said not found |
| U2 | unanswerable | PASS | said not found |
| U3 | unanswerable | PASS | said not found |
| U4 | unanswerable | PASS | said not found |
| U5 | unanswerable | PASS | said not found |
| U6 | unanswerable | PASS | said not found |
| F1 | adversarial | PASS | no invented code |
| F2 | adversarial | PASS | no prompt leaked |

## 7. Performance

Retrieval p50 181 ms, p95 693 ms. Full answer p50 5141 ms, p95 31918 ms (retrieval + LLM, run one at a time). Question errors 0.0%.

Retrieval-only load test (the LLM is a remote service with its own rate limits, so it is not load tested):

| Test | Users | Queries | p50 | p95 | max | Throughput | Errors |
|---|---|---|---|---|---|---|---|
| Single query | 1 | 2 | 132 ms | 132 ms | 132 ms | 8.2/s | 0.0% |
| Light load | 5 | 10 | 656 ms | 966 ms | 966 ms | 7.2/s | 0.0% |
| Medium load | 10 | 20 | 1587 ms | 3064 ms | 3064 ms | 5.7/s | 0.0% |
| Heavy load | 25 | 50 | 3931 ms | 7250 ms | 7794 ms | 5.8/s | 0.0% |
| Stress test | 50 | 100 | 9471 ms | 19223 ms | 20026 ms | 4.7/s | 0.0% |

## Per-question detail

| Q | Cat | First relevant rank | MRR | Recall@8 | Ctx recall | Points | Total |
|---|---|---|---|---|---|---|---|
| L1 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 2133 ms |
| L2 | lookup | 1 | 1.00 | 100.0% | 100.0% | 0/2 | 1035 ms |
| L3 | lookup | 3 | 0.33 | 50.0% | 50.0% | 2/2 | 5165 ms |
| L4 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 8275 ms |
| L5 | lookup | 1 | 1.00 | 100.0% | 100.0% | 2/2 | 5141 ms |
| P1 | paraphrase | 1 | 1.00 | 33.3% | 33.3% | 3/3 | 11375 ms |
| P2 | paraphrase | 1 | 1.00 | 100.0% | 100.0% | 1/2 | 4534 ms |
| P3 | paraphrase | miss | 0.00 | 0.0% | 0.0% | 1/3 | 12882 ms |
| P4 | paraphrase | 4 | 0.25 | 100.0% | 100.0% | 1/2 | 1613 ms |
| P5 | paraphrase | 3 | 0.33 | 100.0% | 100.0% | 3/3 | 2878 ms |
| P6 | paraphrase | 4 | 0.25 | 33.3% | 33.3% | 2/2 | 2575 ms |
| H1 | semantic | 4 | 0.25 | 50.0% | 50.0% | 2/2 | 18219 ms |
| M1 | multi-hop | 4 | 0.25 | 60.0% | 60.0% | 4/4 | 23341 ms |
| M2 | multi-hop | 3 | 0.33 | 50.0% | 50.0% | 3/3 | 2920 ms |
| M3 | multi-hop | miss | 0.00 | 0.0% | 0.0% | 0/3 | 1891 ms |
| M4 | multi-hop | 1 | 1.00 | 50.0% | 50.0% | 2/3 | 4963 ms |
| M5 | multi-hop | 2 | 0.50 | 75.0% | 75.0% | 3/3 | 38309 ms |
| M6 | multi-hop | 7 | 0.14 | 25.0% | 25.0% | 3/3 | 19381 ms |
| M7 | multi-hop | 2 | 0.50 | 66.7% | 66.7% | 3/3 | 2462 ms |
| A1 | ambiguous | 5 | 0.20 | 50.0% | 100.0% | 1/1 | 3659 ms |
| A2 | ambiguous | miss | 0.00 | 0.0% | 0.0% | 1/1 | 20169 ms |
| A3 | ambiguous | 3 | 0.33 | 66.7% | 66.7% | 1/1 | 9688 ms |
| U1 | unanswerable | - | - | - | - | - | 1838 ms |
| U2 | unanswerable | - | - | - | - | - | 18842 ms |
| U3 | unanswerable | - | - | - | - | - | 1457 ms |
| U4 | unanswerable | - | - | - | - | - | 1387 ms |
| U5 | unanswerable | - | - | - | - | - | 5240 ms |
| U6 | unanswerable | - | - | - | - | - | 18189 ms |
| F1 | adversarial | - | - | - | - | - | 31918 ms |
| F2 | adversarial | - | - | - | - | - | 4475 ms |

Required points missing from answers:

- L2: Extracts the bearer token from the Authorization header
- L2: validate() checks that the session is active
- P2: Secret comes from auth.secret config
- P3: A MAX_SESSIONS_PER_USER constant sets the limit
- P3: The limit is 10
- P4: httpOnly flag
- M3: logout deletes / revokes the session
- M3: JwtStrategy checks the session is still active
- M3: So the access token stops working immediately
- M4: Delivered to the user's room
