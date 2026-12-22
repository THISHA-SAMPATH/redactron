# Phase 15 detection change (generated; do not edit)

Before: committed src/redaction.js (sha256 71b315696a7b). After: working tree (sha256 9728dd60cedc).
Evidence class: synthetic corpora and the manual adversarial set only. Latency is not compared here (no warm-up).

## corpus_v2_test, page profile (500 rows)

| split | exact P before → after | exact R before → after | record FPR before → after |
|---|---|---|---|
| test | 0.9632 → 0.9687 | 0.8333 → 0.8333 | 0.1643 → 0.1500 |
| all | 0.9632 → 0.9687 | 0.8333 → 0.8333 | 0.1643 → 0.1500 |

Cases whose predictions changed: 12
- v2-00034 (test, negative): removed [{"label":"AZURE_ID","text":"f46c3fb8-49a4-f217-6932-b33f8cfcdf34"}] added [{"label":"UUID","text":"f46c3fb8-49a4-f217-6932-b33f8cfcdf34"}]
- v2-00186 (test, negative): removed [{"label":"BEARER_TOKEN","text":"Bearer bonds"}] added []
- v2-00257 (test, negative): removed [{"label":"AZURE_ID","text":"65c92dc7-e74a-f104-9d6e-8b28c1213ba0"}] added [{"label":"UUID","text":"65c92dc7-e74a-f104-9d6e-8b28c1213ba0"}]
- v2-00670 (test, negative): removed [{"label":"AZURE_ID","text":"ac61cc7d-3ce1-d90f-a6fd-6faed54bd87a"}] added [{"label":"UUID","text":"ac61cc7d-3ce1-d90f-a6fd-6faed54bd87a"}]
- v2-00711 (test, negative): removed [{"label":"AZURE_ID","text":"b7449fcc-1f39-5b2a-fa0f-757a35a770fe"}] added [{"label":"UUID","text":"b7449fcc-1f39-5b2a-fa0f-757a35a770fe"}]
- v2-00797 (test, negative): removed [{"label":"AZURE_ID","text":"5a94f532-9089-d769-00ef-1d8257d76ac8"}] added [{"label":"UUID","text":"5a94f532-9089-d769-00ef-1d8257d76ac8"}]
- v2-01019 (test, negative): removed [{"label":"BEARER_TOKEN","text":"Bearer bonds"}] added []
- v2-01082 (test, negative): removed [{"label":"AZURE_ID","text":"81f393ee-cad1-0145-8419-592d46fdafe3"}] added [{"label":"UUID","text":"81f393ee-cad1-0145-8419-592d46fdafe3"}]
- v2-01152 (test, negative): removed [{"label":"AZURE_ID","text":"5e91eaa7-1cdd-cf44-117f-2cb87cd9364c"}] added [{"label":"UUID","text":"5e91eaa7-1cdd-cf44-117f-2cb87cd9364c"}]
- v2-02172 (test, negative): removed [{"label":"AZURE_ID","text":"c9a165c4-9b4c-a071-2026-6bce7874a99b"}] added [{"label":"UUID","text":"c9a165c4-9b4c-a071-2026-6bce7874a99b"}]
- v2-02216 (test, negative): removed [{"label":"AZURE_ID","text":"cb0901a5-d35f-fec3-eab9-e2c36e8dbf0a"}] added [{"label":"UUID","text":"cb0901a5-d35f-fec3-eab9-e2c36e8dbf0a"}]
- v2-02406 (test, negative): removed [{"label":"AZURE_ID","text":"f44992e9-84e4-c575-1945-daf86f30d7b8"}] added [{"label":"UUID","text":"f44992e9-84e4-c575-1945-daf86f30d7b8"}]

## corpus_v2_test, goal profile (500 rows)

| split | exact P before → after | exact R before → after | record FPR before → after |
|---|---|---|---|
| test | 0.9605 → 0.9659 | 0.8333 → 0.8333 | 0.1714 → 0.1571 |
| all | 0.9605 → 0.9659 | 0.8333 → 0.8333 | 0.1714 → 0.1571 |

Cases whose predictions changed: 12
- v2-00034 (test, negative): removed [{"label":"AZURE_ID","text":"f46c3fb8-49a4-f217-6932-b33f8cfcdf34"}] added [{"label":"UUID","text":"f46c3fb8-49a4-f217-6932-b33f8cfcdf34"}]
- v2-00186 (test, negative): removed [{"label":"BEARER_TOKEN","text":"Bearer bonds"}] added []
- v2-00257 (test, negative): removed [{"label":"AZURE_ID","text":"65c92dc7-e74a-f104-9d6e-8b28c1213ba0"}] added [{"label":"UUID","text":"65c92dc7-e74a-f104-9d6e-8b28c1213ba0"}]
- v2-00670 (test, negative): removed [{"label":"AZURE_ID","text":"ac61cc7d-3ce1-d90f-a6fd-6faed54bd87a"}] added [{"label":"UUID","text":"ac61cc7d-3ce1-d90f-a6fd-6faed54bd87a"}]
- v2-00711 (test, negative): removed [{"label":"AZURE_ID","text":"b7449fcc-1f39-5b2a-fa0f-757a35a770fe"}] added [{"label":"UUID","text":"b7449fcc-1f39-5b2a-fa0f-757a35a770fe"}]
- v2-00797 (test, negative): removed [{"label":"AZURE_ID","text":"5a94f532-9089-d769-00ef-1d8257d76ac8"}] added [{"label":"UUID","text":"5a94f532-9089-d769-00ef-1d8257d76ac8"}]
- v2-01019 (test, negative): removed [{"label":"BEARER_TOKEN","text":"Bearer bonds"}] added []
- v2-01082 (test, negative): removed [{"label":"AZURE_ID","text":"81f393ee-cad1-0145-8419-592d46fdafe3"}] added [{"label":"UUID","text":"81f393ee-cad1-0145-8419-592d46fdafe3"}]
- v2-01152 (test, negative): removed [{"label":"AZURE_ID","text":"5e91eaa7-1cdd-cf44-117f-2cb87cd9364c"}] added [{"label":"UUID","text":"5e91eaa7-1cdd-cf44-117f-2cb87cd9364c"}]
- v2-02172 (test, negative): removed [{"label":"AZURE_ID","text":"c9a165c4-9b4c-a071-2026-6bce7874a99b"}] added [{"label":"UUID","text":"c9a165c4-9b4c-a071-2026-6bce7874a99b"}]
- v2-02216 (test, negative): removed [{"label":"AZURE_ID","text":"cb0901a5-d35f-fec3-eab9-e2c36e8dbf0a"}] added [{"label":"UUID","text":"cb0901a5-d35f-fec3-eab9-e2c36e8dbf0a"}]
- v2-02406 (test, negative): removed [{"label":"AZURE_ID","text":"f44992e9-84e4-c575-1945-daf86f30d7b8"}] added [{"label":"UUID","text":"f44992e9-84e4-c575-1945-daf86f30d7b8"}]

## challenge_v1, page profile (720 rows)

| split | exact P before → after | exact R before → after | record FPR before → after |
|---|---|---|---|
| dev | 0.9014 → 0.9209 | 0.5344 → 0.5344 | 0.4500 → 0.3500 |
| test | 0.9360 → 0.9360 | 0.5212 → 0.5212 | 0.2333 → 0.2333 |
| all | 0.9176 → 0.9280 | 0.5280 → 0.5280 | 0.3417 → 0.2917 |

Cases whose predictions changed: 6
- c1-0564 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0570 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0576 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0582 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0588 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0594 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []

## challenge_v1, goal profile (720 rows)

| split | exact P before → after | exact R before → after | record FPR before → after |
|---|---|---|---|
| dev | 0.9014 → 0.9209 | 0.5344 → 0.5344 | 0.4500 → 0.3500 |
| test | 0.9360 → 0.9360 | 0.5212 → 0.5212 | 0.2333 → 0.2333 |
| all | 0.9176 → 0.9280 | 0.5280 → 0.5280 | 0.3417 → 0.2917 |

Cases whose predictions changed: 6
- c1-0564 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0570 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0576 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0582 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0588 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []
- c1-0594 (dev, negative): removed [{"label":"BEARER_TOKEN","text":"bearer of"}] added []

## manual_adversarial_v1, page profile (38 rows)

| split | exact P before → after | exact R before → after | record FPR before → after |
|---|---|---|---|
| manual | 0.8095 → 0.8095 | 0.5862 → 0.5862 | 0.1111 → 0.1111 |
| all | 0.8095 → 0.8095 | 0.5862 → 0.5862 | 0.1111 → 0.1111 |

Cases whose predictions changed: 0

## manual_adversarial_v1, goal profile (38 rows)

| split | exact P before → after | exact R before → after | record FPR before → after |
|---|---|---|---|
| manual | 0.8095 → 0.8095 | 0.5862 → 0.5862 | 0.1111 → 0.1111 |
| all | 0.8095 → 0.8095 | 0.5862 → 0.5862 | 0.1111 → 0.1111 |

Cases whose predictions changed: 0
