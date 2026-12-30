// A metadata edit or a repeat confirmation is not a new reimbursement.
export function reimbursementDate(previous, settled, now) {
  if (!settled) return null;
  return previous?.reimbursed && previous.reimbursed_at ? previous.reimbursed_at : now;
}
