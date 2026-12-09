import { gatewayStatus } from '../../../server/agentGateway.js';

/** Whether Trido's default AI is available (no upstream call, no secrets). */
export default function handler(_req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(gatewayStatus());
}
