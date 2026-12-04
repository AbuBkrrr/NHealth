import { Request, Response } from 'express';
import { prisma } from '../config/prisma';

// ============================================================
// GET /api/provider/bank
// ============================================================
export async function getBankAccount(req: Request, res: Response) {
  const userId = req.user!.userId;
  const account = await prisma.bankAccount.findFirst({
    where: { userId, isPrimary: true },
  });
  res.json(account || null);
}

// ============================================================
// POST /api/provider/bank  (older app versions) - same checks as POST /api/earnings/bank:
// the bank confirms the account name, it must match the provider, then card-payment splits are set up.
// ============================================================
export { setPayoutBank as upsertBankAccount } from './platform/finance';

// ============================================================
// DELETE /api/provider/bank
// ============================================================
export async function deleteBankAccount(req: Request, res: Response) {
  const userId = req.user!.userId;
  await prisma.bankAccount.deleteMany({ where: { userId } });
  res.json({ success: true });
}