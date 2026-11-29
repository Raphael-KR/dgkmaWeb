import {
  ANNUAL_DUES,
  payments,
  type Payment,
  type InsertPayment,
  type MembershipStatus,
} from "@shared/schema";
import { and, desc, eq, ne } from "drizzle-orm";
import type { PaymentSummary } from "@shared/contracts";
import { koreaCalendarDay } from "@shared/domain/korea-date";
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
        ORDER BY coalesce(r.received_on, (p.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Seoul')::date) DESC NULLS LAST,
                 p.id DESC`,
      [userId],
    );
    return rows.map(({ createdAt, ...payment }) => ({
      ...payment,
      createdAt: createdAt?.toISOString() ?? null,
    }));
  }

  async getPaymentsByUser(userId: string): Promise<Payment[]> {
    return await db
      .select()
      .from(payments)
      .where(and(eq(payments.userId, userId), ne(payments.status, "ledger_staged")))
      .orderBy(desc(payments.createdAt));
  }

  async createPayment(insertPayment: InsertPayment): Promise<Payment> {
    const [payment] = await db.insert(payments).values(insertPayment).returning();
    return payment;
  }

  async getMembershipStatus(userId: string): Promise<MembershipStatus> {
    if (process.env.REPLIT_DEPLOYMENT === "1") {
      // Production uses completed annual payments until the office ledger goes live there.
      const on = koreaCalendarDay();
      const year = Number(on.slice(0, 4));
      const payments = await this.getPaymentsByUser(userId);
      const completed = payments.filter(
        (payment) =>
          payment.year === year && payment.type === "연회비" && payment.status === "completed",
      );
      const paidAmount = completed.reduce((sum, payment) => sum + payment.amount, 0);
      const isPaid = paidAmount >= ANNUAL_DUES;
      return {
        on,
        year,
        tier: isPaid ? "권리회원" : "일반회원",
        eligible: isPaid,
        reason: isPaid ? "annual-paid" : "insufficient-payment",
        isPaid,
        paidAmount,
        annualDues: ANNUAL_DUES,
        dataThrough: null,
        lastPaidOn: null,
        currentYearPayment: completed[0]
          ? { createdAt: completed[0].createdAt?.toISOString() ?? null }
          : null,
      };
    }
    const [member] = await readAnnualMembership(pool, [userId]);
    if (!member) throw new Error("회원 등급 조회 대상이 없습니다.");
    return member.status;
  }
}
