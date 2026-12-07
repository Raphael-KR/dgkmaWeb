import { z } from "zod";

export const PROFILE_AFFILIATION_MAX_LENGTH = 100;

export const profileAffiliationSchema = z
  .string()
  .trim()
  .max(
    PROFILE_AFFILIATION_MAX_LENGTH,
    `직장·직함은 ${PROFILE_AFFILIATION_MAX_LENGTH}자까지 입력할 수 있습니다.`,
  )
  .nullable()
  .transform((value) => value || null);

export const updateProfileSchema = z.object({
  affiliation: profileAffiliationSchema,
  expectedAffiliation: profileAffiliationSchema.optional(),
});
export type UpdateProfile = z.infer<typeof updateProfileSchema>;
