import { prisma } from '../config/prisma';
import { notify } from './notify';
import { grantRewardCoins } from './coins';

/**
 * Fees a patient owes N-Health, carried to their next bill (see the PatientCharge model).
 *
 * Pharmacy orders: only dispensed medicines count as a service. Cancelling before the order is out for delivery is
 * free (full refund). Cancelling, or refusing it at the door, once it is on its way costs N-Health's fee on the order:
 *  - deposit paid: taken from the deposit (cancellation policy);
 *  - pay on delivery: added to the patient's next booking (that bill = service + the fee);
 * and the pharmacy gets reward coins for the wasted trip.
 */
export const DISPATCH_COINS = 20;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Attaches the patient's unpaid fees to a new booking so they are paid with it. */
export async function attachCharges(userId: string, type: string, id: string) {
  await prisma.patientCharge.updateMany({ where: { userId, status: 'OWED' }, data: { status: 'APPLIED', appliedToType: type, appliedToId: id } });
}

/** Fees carried on this bill (N-Health's money, on top of the service). */
export async function appliedTotal(type: string, id: string) {
  const a = await prisma.patientCharge.aggregate({ where: { appliedToType: type, appliedToId: id, status: { in: ['APPLIED', 'PAID'] } }, _sum: { amount: true } });
  return r2(Number(a._sum.amount || 0));
}

/** The bill carrying the fees was paid (card, cash, coins or its deposit). */
export async function markChargesPaid(type: string, id: string) {
  await prisma.patientCharge.updateMany({ where: { appliedToType: type, appliedToId: id, status: 'APPLIED' }, data: { status: 'PAID', paidAt: new Date() } });
}

/** The booking carrying the fees was cancelled (or fully refunded): they go back to the next booking. */
export async function releaseCharges(type: string, id: string, includePaid = false) {
  await prisma.patientCharge.updateMany({
    where: { appliedToType: type, appliedToId: id, status: { in: includePaid ? ['APPLIED', 'PAID'] : ['APPLIED'] } },
    data: { status: 'OWED', appliedToType: null, appliedToId: null, paidAt: null },
  });
}

/**
 * Cancels a pharmacy order on the patient's side: by the patient, or the pharmacy reporting the patient refused it /
 * wasn't there on delivery. Free before dispatch; once on its way N-Health's fee applies and the pharmacy is rewarded.
 */
export async function cancelPharmacyOrder(orderId: string, how: 'PATIENT' | 'REFUSED', reason: string) {
  const o = await prisma.pharmacyOrder.findUnique({ where: { id: orderId }, include: { pharmacy: true, patient: true } });
  if (!o) return null;
  const onRoute = o.status === 'OUT_FOR_DELIVERY';
  // N-Health's fee on the order, worked out before it is cancelled.
  let fee = 0;
  if (onRoute) {
    const { planFor } = await import('./splits');
    const plan = await planFor('PHARMACY_ORDER', o.id, o.patient.userId).catch(() => null);
    fee = plan ? r2(plan.commission + plan.patientFee) : 0;
  }
  const done = await prisma.pharmacyOrder.updateMany({ where: { id: o.id, status: { in: ['PENDING', 'PROCESSING', 'READY', 'OUT_FOR_DELIVERY'] } }, data: { status: 'CANCELLED', declineReason: reason } });
  if (!done.count) return null;
  // Nothing was dispensed: the medicines go back on the shelf.
  for (const i of ((o.items as any[]) || [])) if (i.inventoryId) await prisma.inventory.updateMany({ where: { id: i.inventoryId }, data: { stock: { increment: i.qty } } });
  const { refundCoinPayment } = await import('./checkout');
  const { closeDeposit, depositFor } = await import('./deposits');
  const dep = await depositFor('PHARMACY_ORDER', o.id);
  const label = how === 'REFUSED' ? 'refused on delivery' : 'cancelled by you';

  if (!onRoute) {
    await refundCoinPayment('PHARMACY_ORDER', o.id, 'order cancelled before dispatch');
    await closeDeposit('PHARMACY_ORDER', o.id, 'PATIENT_FREE', 'order cancelled before dispatch');
    await notify(o.pharmacy.userId, 'order', 'Order cancelled', `A patient cancelled an order before it was dispatched${reason ? ': ' + reason : ''}.`, { data: { orderId: o.id } });
    return { refunded: 'full', fee: 0 };
  }

  if (dep?.status === 'PAID') {
    // N-Health's fee (and the pharmacy's late-cancel share) come out of the deposit; the rest is refunded.
    await closeDeposit('PHARMACY_ORDER', o.id, 'PATIENT', `order ${label} while out for delivery`, true);
  } else {
    // Pay on delivery (or paid in full): refund what was paid, and carry N-Health's fee to the next booking.
    await refundCoinPayment('PHARMACY_ORDER', o.id, `order ${label} while out for delivery`);
    await closeDeposit('PHARMACY_ORDER', o.id, 'PATIENT', `order ${label} while out for delivery`, true);
    if (fee > 0) {
      await prisma.patientCharge.create({ data: { userId: o.patient.userId, amount: fee, reason: `Pharmacy order ${label} while out for delivery`, sourceType: 'PHARMACY_ORDER', sourceId: o.id } }).catch((e: any) => { if (e?.code !== 'P2002') throw e; });
      await notify(o.patient.userId, 'payment', 'Cancellation fee', `Your pharmacy order was ${label} after it was dispatched. N-Health's ${fee.toLocaleString()} fee will be added to your next booking.`, { email: true, data: { orderId: o.id } });
    }
  }
  // The pharmacy made a wasted trip: reward coins.
  await grantRewardCoins(o.pharmacy.userId, DISPATCH_COINS, 'dispatch_' + o.id, 'For a delivery the patient cancelled or refused').catch(() => null);
  await notify(o.pharmacy.userId, 'order', 'Order cancelled on delivery', `The order was ${how === 'REFUSED' ? 'refused by the patient' : 'cancelled by the patient'} while out for delivery. Put the medicines back in stock (done automatically). You got ${DISPATCH_COINS} reward coins for the trip.`, { data: { orderId: o.id } });
  return { refunded: dep?.status === 'PAID' ? 'part' : 'paid amount', fee };
}
