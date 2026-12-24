import { z } from "zod";

export const publicInfoPath = "/api/public/association";
const label = z.string().trim().min(1).max(300);
const won = z.number().int().positive().safe();
const textList = z.array(label).min(1).max(30);

export const profileSchema = z
  .object({
    name: label,
    contact: z
      .object({
        registrationNumber: label,
        address: label,
        email: z.string().email(),
        inquiryUrl: z.string().url().startsWith("https://"),
        inquiryPerson: label,
      })
      .strict(),
    account: z
      .object({
        bank: label,
        shortBank: label,
        number: z.string().regex(/^[0-9-]{5,40}$/),
        holder: label,
      })
      .strict(),
  })
  .strict();

export const supportSchema = z
  .object({
    familyScope: label,
    eligibility: label,
    fees: z.array(z.object({ label, won }).strict()).min(1).max(20),
    textEstimates: z.object({ short: won, long: won }).strict(),
  })
  .strict();

export const annualBenefitsSchema = z
  .object({
    announcement: label,
    presidentTerm: z.number().int().positive(),
    personalGift: won,
    giftCondition: label,
    benefits: textList,
    contactRequests: textList,
  })
  .strict();

export const duesOffices = [
  "회장",
  "수석부회장",
  "부회장",
  "감사",
  "총회의장",
  "이사",
  "일반회원",
] as const;
export const rateSchema = z
  .object({
    role: z.enum(duesOffices),
    monthly: won,
    annual: won,
  })
  .strict();

export function publicSchedule(input: unknown) {
  const rows = z.array(rateSchema).safeParse(input);
  if (!rows.success) return { status: "incomplete" as const, rates: [] };
  if (!rows.data.length) return { status: "pending" as const, rates: [] };
  const rates = new Map(rows.data.map((rate) => [rate.role, rate]));
  if (rates.size !== duesOffices.length || rows.data.length !== rates.size) {
    return { status: "incomplete" as const, rates: [] };
  }
  return {
    status: "published" as const,
    rates: duesOffices.map((role) => rates.get(role)!),
  };
}

export const publicInfoSchema = z
  .object({
    asOf: z.string().date(),
    profile: profileSchema,
    president: label,
    support: supportSchema.extend({ effectiveFrom: z.string().date().nullable() }).nullable(),
    annual: annualBenefitsSchema.extend({ president: label }).nullable(),
    dues: z
      .object({
        status: z.enum(["published", "pending", "incomplete"]),
        rates: z.array(rateSchema),
      })
      .strict(),
  })
  .strict();
export type PublicInfo = z.infer<typeof publicInfoSchema>;
