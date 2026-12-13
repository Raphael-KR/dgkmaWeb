// Both consumers supply periods(as_of, year) using Korea calendar days.
export const effectiveRatesSql = `
  SELECT DISTINCT ON (p.as_of,r.role) p.as_of, r.role, r.monthly, r.annual
  FROM periods p JOIN public.dues_rates r ON r.year=p.year AND r.effective_on <= p.as_of
  ORDER BY p.as_of, r.role, r.effective_on DESC, r.version DESC
`;
