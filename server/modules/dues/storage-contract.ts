import type { Payment, InsertPayment, MembershipStatus } from "@shared/schema";
import type { PaymentSummary } from "@shared/contracts";

export interface DuesStorageContract {
  getMemberPaymentHistory(userId: string): Promise<PaymentSummary[]>;
  getPaymentsByUser(userId: string): Promise<Payment[]>;
  createPayment(payment: InsertPayment): Promise<Payment>;
  getMembershipStatus(userId: string): Promise<MembershipStatus>;
}
