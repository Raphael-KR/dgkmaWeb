import {
  insertPaymentSchema,
  payments,
  type Payment,
  type InsertPayment,
  type MembershipStatus,
} from "@shared/schema";
import type { PaymentSummary } from "@shared/contracts";
import { readAnnualMembership } from "./annual-membership";
import { db, pool } from "../../db";
import type { DuesStorageContract } from "./storage-contract";

export class DuesStorage implements DuesStorageContract {
  async getMemberPaymentHistory(userId: string): Promise<PaymentSummary[]> {
    // The office ledger keeps the bank deposit date and each member's allocation separately.
    const { rows } = await pool.query<
      Omit<PaymentSummary, "createdAt"> & Pick<Payment, "createdAt">
    >(
      `SELECT p.id, p.year, p.type, p.amount,
              CASE WHEN p.status = 'ledger_staged' THEN 'completed' ELSE p.status END AS status,
              to_char(r.received_on, 'YYYY-MM-DD') AS "receivedOn",
              p.created_at AT TIME ZONE 'UTC' AS "createdAt"
         FROM public.payments p
         LEFT JOIN public.dues_receipts r ON r.id = p.dues_receipt_id
        WHERE p.user_id = $1
          AND (p.type <> '연회비' OR (p.status = 'ledger_staged' AND r.id IS NOT NULL))
        ORDER BY coalesce(r.received_on, (p.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Seoul')::date) DESC NULLS LAST,
                 p.id DESC`,
      [userId],
    );
    return rows.map(({ createdAt, ...payment }) => ({
      ...payment,
      createdAt: createdAt?.toISOString() ?? null,
    }));
  }

  async createPayment(insertPayment: InsertPayment): Promise<Payment> {
    const [payment] = await db
      .insert(payments)
      .values(insertPaymentSchema.parse(insertPayment))
      .returning();
    return payment;
  }

  async getMembershipStatus(userId: string): Promise<MembershipStatus> {
    const [member] = await readAnnualMembership(pool, [userId]);
    if (!member) throw new Error("회원 등급 조회 대상이 없습니다.");
    return member.status;
  }
}
