import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors } from '../_lib/common.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;

  res.status(200).json({
    success: true,
    message: 'Pengunduhan model lokal hanya berlaku pada instans lokal Trido.'
  });
}
