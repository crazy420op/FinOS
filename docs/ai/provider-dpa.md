# Data Processing Agreement (DPA) Requirements Template for AI Inference Providers

**Document Status:** DRAFT / UNSIGNED TEMPLATE  
**Classification:** Legal & Compliance Requirement Specification  
**Governing Standard:** India Digital Personal Data Protection (DPDP) Act, 2023 & FinOS AI Boundary ADR 0002  

> [!IMPORTANT]
> **LEGAL NOTICE & HUMAN GATE:**
> This document is a technical and regulatory requirements template for prospective AI inference providers.
> It contains **no assumed legal authority** and **no simulated signatures**.
> AI narration remains disabled in production (`FINOS_COPILOT_PROVIDER_ENABLED=false`, `AI_NARRATION=off`)
> until this agreement is negotiated, reviewed by qualified legal counsel, and formally executed by an authorized
> officer of the business and the model provider.

---

## 1. Scope & Egress Minimization Contract

In accordance with FinOS ADR 0002 and the Narrative Scaffold Contract:
1. **Zero Financial Data Transmission:** Outbound payloads from FinOS to the Provider are strictly restricted to:
   ```json
   {
     "category": "receivables.overdue | payables.due | money.unmatched | stock.low | period.close",
     "locale": "en | hi"
   }
   ```
2. **Strict Prohibition:** Outbound payloads shall NEVER contain financial amounts, transaction counts, dates, customer names, vendor names, GSTINs, bank accounts, invoice identifiers, notes, or personally identifiable information (PII).
3. **No Direct User Prompts:** Free-form user text, chat prompts, and system prompts containing customer context are strictly banned from egress.

---

## 2. Mandatory Data Processing Obligations

Any prospective provider must formally agree in writing to the following processing covenants:

### 2.1. Zero Data Retention (Ephemeral Processing Only)
- The Provider shall process payloads exclusively in volatile memory for the duration of the HTTP inference request.
- The Provider shall NOT persist, cache, store, log, or record any portion of the request body, prompt tokens, or generated completions to persistent storage, debug logs, or internal diagnostic stores.
- Data must be purged immediately upon transmission of the HTTP response or upon request timeout/abort.

### 2.2. Strict Prohibition on Model Training
- The Provider covenants that no customer payloads, prompt metadata, or generated outputs will be used, directly or indirectly, to train, retrain, fine-tune, align, evaluate, or benchmark any foundational model, classifier, or AI system owned or operated by the Provider or any third party.

### 2.3. Data Residency & Subprocessors
- Processing must occur within designated secure data centers compliant with Indian data localization requirements where applicable under the DPDP Act 2023.
- All subprocessors involved in serving inference must be explicitly disclosed, vetted, and bound by identical non-retention and non-training terms.
- No offshore data transfer shall occur without prior written authorization from the Data Fiduciary (FinOS Business Owner).

### 2.4. Cryptographic Security in Transit
- Ingestion endpoints must enforce TLS 1.3 with modern cipher suites.
- Provider API keys must be isolated per tenant or per environment, encrypted at rest via KMS, and revocable instantaneously.

### 2.5. Service Level Agreement & Bounded Latency
- Maximum response timeout: 2,500 ms (FinOS client will abort after 2.5s and fall back to local deterministic templates).
- Circuit breaker / fail-safe: Provider errors or elevated latencies must return clean HTTP 5xx responses without triggering retry storms.

---

## 3. Incident Notification & Audit Rights

1. **Security Incidents:** The Provider must notify FinOS within 24 hours of becoming aware of any actual or suspected unauthorized access, breach, or compromise affecting FinOS inference pipelines.
2. **Audit & Attestation:** The Provider must make available current third-party security certifications (SOC 2 Type II, ISO/IEC 27001) verifying compliance with zero-retention and zero-training policies.

---

## 4. Execution Block (Unsigned)

*This agreement is not in effect until signed by both parties.*

### For Data Fiduciary (FinOS Operator):
- **Entity:** __________________________________
- **Authorized Signatory:** __________________________________
- **Title:** __________________________________
- **Date:** __________________________________
- **Signature:** __________________________________

### For Data Processor (Model Inference Provider):
- **Provider Entity:** __________________________________
- **Authorized Signatory:** __________________________________
- **Title:** __________________________________
- **Date:** __________________________________
- **Signature:** __________________________________
