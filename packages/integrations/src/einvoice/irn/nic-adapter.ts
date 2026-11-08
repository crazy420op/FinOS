// NIC Direct Adapter
// Explicitly NOT_CONFIGURED until verified protocol material is available
// No speculative implementation

import type {
  IrnGenerateRequest,
  IrnGenerateResponse,
  IrnCancelRequest,
  IrnCancelResponse,
  IrnStatusRequest,
  IrnStatusResponse,
  EwayGenerateRequest,
  EwayGenerateResponse,
  EwayUpdateVehicleRequest,
  EwayUpdateVehicleResponse,
  EwayExtendRequest,
  EwayExtendResponse,
  EwayCancelRequest,
  EwayCancelResponse,
  EwayStatusRequest,
  EwayStatusResponse,
  Result,
  ProviderOperationError,
} from '../types.js';

/**
 * NIC Direct Adapter - NOT CONFIGURED
 * 
 * This adapter explicitly returns NOT_CONFIGURED for all operations.
 * It exists as a placeholder for when NIC publishes verified protocol
 * documentation and certificates for direct integration.
 * 
 * Do not implement speculative vendor authentication or protocol handling here.
 * Wait for official NIC API specification and certificates.
 */
export class IrnNicDirectAdapter {
  readonly providerName = 'NIC' as const;
  readonly isConfigured = false;

  private createNotConfiguredError(operation: string): ProviderOperationError {
    return {
      status: 'NOT_CONFIGURED',
      reason: `NIC Direct ${operation} not configured - protocol material not verified. ` +
        `Waiting for official NIC API specification and certificates.`
    };
  }

  // ----- IRN Operations -----

  async generateIrn(_request: IrnGenerateRequest): Promise<Result<IrnGenerateResponse>> {
    return { ok: false, error: this.createNotConfiguredError('IRN Generation') };
  }

  async cancelIrn(_request: IrnCancelRequest): Promise<Result<IrnCancelResponse>> {
    return { ok: false, error: this.createNotConfiguredError('IRN Cancellation') };
  }

  async getIrnStatus(_request: IrnStatusRequest): Promise<Result<IrnStatusResponse>> {
    return { ok: false, error: this.createNotConfiguredError('IRN Status') };
  }

  // ----- E-way Operations -----

  async generateEway(_request: EwayGenerateRequest): Promise<Result<EwayGenerateResponse>> {
    return { ok: false, error: this.createNotConfiguredError('E-way Generation') };
  }

  async updateEwayVehicle(_request: EwayUpdateVehicleRequest): Promise<Result<EwayUpdateVehicleResponse>> {
    return { ok: false, error: this.createNotConfiguredError('E-way Vehicle Update') };
  }

  async extendEway(_request: EwayExtendRequest): Promise<Result<EwayExtendResponse>> {
    return { ok: false, error: this.createNotConfiguredError('E-way Extension') };
  }

  async cancelEway(_request: EwayCancelRequest): Promise<Result<EwayCancelResponse>> {
    return { ok: false, error: this.createNotConfiguredError('E-way Cancellation') };
  }

  async getEwayStatus(_request: EwayStatusRequest): Promise<Result<EwayStatusResponse>> {
    return { ok: false, error: this.createNotConfiguredError('E-way Status') };
  }
}
