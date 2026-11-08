# GST/IRN/e-Way-Bill Implementation Summary

## Core Files & Interfaces

### IRN Generation Pipeline
- **Entry Point**: `POST /api/v1/invoices/:id/generate-irn`
- **Service**: `src/lib/server/irnSim.ts` → `packages/integrations/src` (production)
- **Payload**: `src/lib/einvoice.ts:buildEInvoicePayload`
- **Response**: `{ Irn, AckNo, AckDt, Status, Remarks }`
- **Database**: `finos.invoice_irns` (business_id, invoice_id PK)

### NIC v1.03 Compliance
- **IRN Formula**: `SHA256(sellerGstin + FY + "INV" + docNo)` → 64-char hex
- **GSTIN Validation**: Real mod-36 checksum algorithm (weights 1,2 cycling)
- **AckDt Format**: ISO timestamp (stored as timestamptz)
- **QR Code**: JSON with IRN + signed data (production requires signing)

### Cancellation API
- **Endpoint**: `POST /irp/v1/cancel`
- **Request**: `{ Irn, CnlRsn (1-4), CnlRem }`
- **Reason Mapping**: Duplicate→1, DataEntry→2, Order→3, Other→4
- **Window**: 24 hours from generation (NIC requirement)

## E-Way-Bill Integration
- **Transport Section**: `EwbDtls` in payload (`TransId, TransName, TransMode, VehicleNo`)
- **Response Extension**: `EwbNo, EwbDt, EwbValidTill`
- **Linkage**: Store EWB alongside IRN in same table
- **Validation**: VAHAN API for vehicle, GSP for transporter GSTIN

## Configuration Requirements

### Database Extensions
```sql
-- Add to invoice_irns table
alter table finos.invoice_irns add column ewb_no text;
alter table finos.invoice_irns add column ewb_dt timestamptz;
alter table finos.invoice_irns add column ewb_valid_till timestamptz;
```

### Integration Config
```json
{
  "irn": {
    "provider": "nic",
    "sandbox": "https://einvoice1.gst.gov.in",
    "retry": { "attempts": 3, "delay": 1000 }
  },
  "ewaybill": {
    "provider": "vahan",
    "validation": true,
    "gsp": "your-gsp-provider"
  }
}
```

## Deployment Checklist

### Pre-Production
- [ ] GSP/ASP contract signed
- [ ] PAN certificate obtained
- [ ] Digital signing infrastructure (HSM/cloud)
- [ ] API credentials stored in vault
- [ ] Database migrations applied
- [ ] Smoke tests against sandbox

### Go-Live
- [ ] Switch from simulation to live NIC
- [ ] Enable e-way-bill generation
- [ ] Configure monitoring/alerts
- [ ] Train finance team on cancellation window

## Risk Mitigation

- **Duplicate IRN**: Check `invoice_irns` before generation
- **Network Failures**: Retry with exponential backoff
- **Certificate Expiry**: Monitor 30 days before expiry
- **Rate Limits**: Implement queue for bulk IRN generation
- **Data Corruption**: Atomic transactions (IRN + persistence)

## Estimated Timeline
- **Week 1**: Transport layer & credential setup
- **Week 2**: Digital signing & testing
- **Week 3**: E-way-bill integration
- **Week 4**: UAT & production deployment
