// IRN Adapter Interface
// Provider-neutral interface for IRN operations

import type {
  IrnGenerateRequest,
  IrnGenerateResponse,
  IrnCancelRequest,
  IrnCancelResponse,
  IrnStatusRequest,
  IrnStatusResponse,
  Result,
} from '../types.js';

/**
 * Base IRN Adapter interface - implementors must handle IRN API calls
 * All methods return Result<T> for explicit error handling
 */
export interface IrnAdapter {
  generateIrn(request: IrnGenerateRequest): Promise<Result<IrnGenerateResponse>>;
  cancelIrn(request: IrnCancelRequest): Promise<Result<IrnCancelResponse>>;
  getIrnStatus(request: IrnStatusRequest): Promise<Result<IrnStatusResponse>>;
}

/**
 * E-way Adapter interface - for e-way bill operations
 */
export interface EwayAdapter {
  generateEway(request: import('../types.js').EwayGenerateRequest): Promise<Result<import('../types.js').EwayGenerateResponse>>;
  updateEwayVehicle(request: import('../types.js').EwayUpdateVehicleRequest): Promise<Result<import('../types.js').EwayUpdateVehicleResponse>>;
  extendEway(request: import('../types.js').EwayExtendRequest): Promise<Result<import('../types.js').EwayExtendResponse>>;
  cancelEway(request: import('../types.js').EwayCancelRequest): Promise<Result<import('../types.js').EwayCancelResponse>>;
  getEwayStatus(request: import('../types.js').EwayStatusRequest): Promise<Result<import('../types.js').EwayStatusResponse>>;
}

/**
 * Combined adapter for both IRN and E-way operations
 */
export interface UnifiedGstAdapter extends IrnAdapter, EwayAdapter {
  readonly providerName: 'NIC' | 'GSP' | 'SIMULATION';
  readonly isConfigured: boolean;
}