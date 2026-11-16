# Way Finding — Test Coverage & Verification Guide

This document describes the automated test suites, coverage details, and instructions for running tests.

---

## 1. Test Suite Architecture

Testing is built on **Vitest 2.1**, providing rapid execution, native TypeScript support, and isolated unit/integration runs.

```text
tests/
  ├── algorithms.test.ts    # Prefix Trie autocomplete, Min-Heap Priority Queue, Inverted Index
  ├── schedules.test.ts     # Recurrence rules, America/New_York DST transitions, Leave-by formula
  ├── routing.test.ts       # Multimodal transit routing, walking penalties, disruption detection
  ├── monitoring.test.ts    # Commute re-evaluation, alert generation, deduplication & throttling
  └── e2e.test.ts           # End-to-end verification of all core user journeys (Section 10 criteria)
```

---

## 2. Test Coverage Matrix

| Test Suite | File | Tests | Key Invariants Verified |
|---|---|---|---|
| **Algorithms** | `tests/algorithms.test.ts` | 9 | - Trie prefix lookup in $O(p + k)$<br>- Autocomplete line token & borough search<br>- $O(1)$ station ID lookup<br>- Min-heap earliest task ordering<br>- Priority queue removal and overdue task popping<br>- Inverted index alert-to-commute postings retrieval |
| **Schedules** | `tests/schedules.test.ts` | 5 | - Formula: $\text{LeaveBy} = \text{Arrival} - \text{Duration} - \text{Buffer}$<br>- Recurring Mon–Fri weekly scheduling<br>- One-time date commute scheduling<br>- Late-night cross-midnight transitions<br>- 12-hour AM/PM formatting |
| **Routing** | `tests/routing.test.ts` | 3 | - Multimodal door-to-door calculation<br>- Walking access times and transfer complex penalties<br>- Disruption detection on affected lines<br>- Validation error on identical origin and destination |
| **Monitoring** | `tests/monitoring.test.ts` | 3 | - Automatic commute evaluation<br>- Disruption alert creation with side-by-side alternative comparison<br>- Deduplication and throttling to prevent user notification spam |
| **End-to-End** | `tests/e2e.test.ts` | 5 | - **Journey 1:** Check commute in seconds (Hero card with leave-by & ETA)<br>- **Journey 2:** Plan new trip with Arrive-by deadline<br>- **Journey 3:** Save, edit, pause, and delete recurring commute<br>- **Journey 4:** Save one-time appointment/flight commute<br>- **Journeys 5 & 6:** Actionable alerts with side-by-side alternative comparison |

---

## 3. How to Run Tests

### Running All Tests
```bash
npm test
```

### Running in Watch Mode
```bash
npx vitest
```

### Running a Specific Test File
```bash
npx vitest run tests/algorithms.test.ts
npx vitest run tests/e2e.test.ts
```

### Running Typechecks and Build Verification
```bash
npm run build
```
*(Executes Vite client production bundling and `tsc` server compilation).*
