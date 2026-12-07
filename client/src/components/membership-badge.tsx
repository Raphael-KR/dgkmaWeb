import { Badge } from "@/components/ui/badge";
import { Crown } from "lucide-react";
import type { MembershipTier } from "@shared/contracts";

export function DirectoryMembershipBadge({
  isMember,
  isRightsMember,
}: {
  isMember: boolean;
  isRightsMember: boolean;
}) {
  if (isMember && isRightsMember) return <MembershipBadge tier="권리회원" className="shrink-0" />;
  return (
    <Badge variant={isMember ? "default" : "outline"} className="shrink-0">
      {isMember ? "회원" : "동문회 미가입자"}
    </Badge>
  );
}

export function MembershipBadge({ tier, className }: { tier: MembershipTier; className?: string }) {
  if (tier === "권리회원") {
    return (
      <Badge
        className={`bg-amber-100 text-amber-800 hover:bg-amber-100 text-xs px-3 py-1 ${className ?? ""}`}
        data-testid="badge-membership-tier"
      >
        <Crown className="mr-1" size={12} />
        권리회원
      </Badge>
    );
  }
  return (
    <Badge
      variant="secondary"
      className={`text-xs px-3 py-1 ${className ?? ""}`}
      data-testid="badge-membership-tier"
    >
      {tier}
    </Badge>
  );
}
