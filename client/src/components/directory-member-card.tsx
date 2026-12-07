import { Link } from "wouter";
import type { DirectoryAlumni } from "@shared/contracts/directory";
import { DirectoryMembershipBadge } from "@/components/membership-badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

type CardMember = Pick<
  DirectoryAlumni,
  | "name"
  | "profileImage"
  | "position"
  | "regionalAssociationPosition"
  | "academicLabel"
  | "isMatched"
> &
  Pick<DirectoryAlumni, "management"> & { isRightsMember?: boolean };

export function DirectoryPositions({
  position,
  regionalAssociationPosition,
}: Pick<DirectoryAlumni, "position" | "regionalAssociationPosition">) {
  if (!position && !regionalAssociationPosition) return null;
  return (
    <dl className="space-y-0.5 text-xs font-normal">
      {position && (
        <div>
          <dt className="inline text-muted-foreground">본회 직책 </dt>
          <dd className="inline">{position}</dd>
        </div>
      )}
      {regionalAssociationPosition && (
        <div>
          <dt className="inline text-muted-foreground">지역 한의사회 직책 </dt>
          <dd className="inline">{regionalAssociationPosition}</dd>
        </div>
      )}
    </dl>
  );
}

export function DirectoryMemberCard({
  member,
  ownProfile,
}: {
  member: CardMember;
  ownProfile?: { isAdmin: boolean | null };
}) {
  const avatar = (
    <Avatar key={member.profileImage}>
      {member.profileImage && <AvatarImage src={member.profileImage} alt="" />}
      <AvatarFallback className="bg-gray-200 font-bold text-gray-600">
        {member.name.charAt(0) || "?"}
      </AvatarFallback>
    </Avatar>
  );

  return (
    <Card className="min-w-0 shadow-sm">
      <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {ownProfile ? (
            <Link
              href="/profile"
              aria-label="내 정보로 이동"
              className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {avatar}
            </Link>
          ) : (
            avatar
          )}
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-bold">{member.name}</p>
            <DirectoryPositions {...member} />
            {member.academicLabel && (
              <p className="text-sm text-gray-600">{member.academicLabel}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {member.management?.filters.includes("사망") ? (
            <Badge variant="outline">사망</Badge>
          ) : (
            member.isRightsMember !== undefined && (
              <DirectoryMembershipBadge
                isMember={member.isMatched}
                isRightsMember={member.isRightsMember}
              />
            )
          )}
          {member.management && !member.isMatched && member.isRightsMember && (
            <Badge variant="secondary">권리회원</Badge>
          )}
          {ownProfile?.isAdmin && (
            <Link
              href="/admin"
              aria-label="관리자 화면으로 이동"
              className="inline-flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2"
              data-testid="link-admin-panel"
            >
              <Badge className="bg-red-100 px-3 py-1 text-xs text-red-800 hover:bg-red-200">
                관리자
              </Badge>
            </Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
